import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeD1 } from "./fake-env";

vi.mock("../src/worker/hub-client", () => ({ hub: vi.fn(), hubReload: vi.fn(async () => undefined), hubView: vi.fn() }));
import { MIGRATIONS } from "../src/worker/db";
import { notify } from "../src/worker/notify";
import { admin } from "../src/worker/routes/admin";
import { b64url, b64urlDecode, buildPushRequest, deviceId, encryptPayload, generateVapidKeys, isAcceptableEndpoint, isGone, vapidJwt } from "../src/worker/webpush";

// RFC 8291 §5 / Appendix A.
const RFC = {
	plaintext: "When I grow up, I want to be a watermelon",
	auth: "BTBZMqHH6r4Tts7J_aSIgg",
	uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
	asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
	asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
	salt: "DGv6ra1nlYgDCS1FRnbzlw",
	body:
		"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
		"mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
		"pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

const concat = (...p: Uint8Array[]) => {
	const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
	let i = 0;
	for (const x of p) (o.set(x, i), (i += x.length));
	return o;
};
async function hmac(key: Uint8Array, data: Uint8Array) {
	const k = await crypto.subtle.importKey("raw", key as Uint8Array<ArrayBuffer>, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as Uint8Array<ArrayBuffer>));
}
const hkdf = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) => (await hmac(await hmac(salt, ikm), concat(info, new Uint8Array([1])))).slice(0, n);

/** A browser's push keys, as PushManager.subscribe() would produce. */
async function fakeBrowser(endpoint = "https://web.push.apple.com/QGzVt0exampleToken") {
	const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
	const pub = new Uint8Array((await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer);
	return { endpoint, keys: { p256dh: b64url(pub), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) }, privateKey: kp.privateKey };
}
/** Independent RFC 8291 decryption (what the browser does). */
async function decryptPush(body: Uint8Array, uaPrivate: CryptoKey, p256dh: string, auth: string): Promise<string> {
	const salt = body.slice(0, 16);
	const idlen = body[20];
	const asPublic = body.slice(21, 21 + idlen);
	const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
	const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPrivate, 256));
	const te = new TextEncoder();
	const ikm = await hkdf(b64urlDecode(auth), ecdh, concat(te.encode("WebPush: info\0"), b64urlDecode(p256dh), asPublic), 32);
	const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
	const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
	const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
	const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, body.slice(21 + idlen)));
	if (plain[plain.length - 1] !== 2) throw new Error("missing last-record delimiter");
	return new TextDecoder().decode(plain.slice(0, -1));
}

describe("Web Push crypto", () => {
	it("reproduces the RFC 8291 example byte for byte", async () => {
		const pub = b64urlDecode(RFC.asPublic);
		const jwk = { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)), d: RFC.asPrivate };
		const senderKeys = {
			privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
			publicKey: await crypto.subtle.importKey("raw", pub, { name: "ECDH", namedCurve: "P-256" }, true, []),
		};
		const out = await encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth }, new TextEncoder().encode(RFC.plaintext), { senderKeys, salt: b64urlDecode(RFC.salt) });
		expect(b64url(out)).toBe(RFC.body);
	});

	it("signs a VAPID ES256 JWT that verifies with the advertised key", async () => {
		const keys = await generateVapidKeys();
		const now = 1_800_000_000;
		const jwt = await vapidJwt(keys, "https://web.push.apple.com", "https://dash.example", now);
		const [h, p, s] = jwt.split(".");
		expect(JSON.parse(new TextDecoder().decode(b64urlDecode(p)))).toEqual({ aud: "https://web.push.apple.com", exp: now + 12 * 3600, sub: "https://dash.example" });
		const pub = await crypto.subtle.importKey("raw", b64urlDecode(keys.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
		expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
	});

	it("builds a request a browser can decrypt", async () => {
		const keys = await generateVapidKeys();
		const sub = await fakeBrowser("https://fcm.googleapis.com/fcm/send/abc");
		const req = await buildPushRequest(keys, { endpoint: sub.endpoint, ...sub.keys }, new TextEncoder().encode("hi 🔔"), { ttl: 60, subject: "https://dash.example" });
		expect(req.headers.get("content-encoding")).toBe("aes128gcm");
		expect(req.headers.get("authorization")).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
		expect(await decryptPush(new Uint8Array(await req.arrayBuffer()), sub.privateKey, sub.keys.p256dh, sub.keys.auth)).toBe("hi 🔔");
	});

	it("classifies dead subscriptions and rejects non-push endpoints", () => {
		expect(isGone(410, "")).toBe(true);
		expect(isGone(404, "")).toBe(true);
		expect(isGone(400, '{"reason":"BadDeviceToken"}')).toBe(true);
		expect(isGone(400, '{"reason":"BadWebPushToken"}')).toBe(true); // Apple, seen live for a made-up token
		expect(isGone(503, "")).toBe(false);
		expect(isAcceptableEndpoint("https://web.push.apple.com/abc")).toBe(true);
		for (const bad of ["http://web.push.apple.com/x", "https://localhost/x", "https://10.0.0.1/x", "nope"]) expect(isAcceptableEndpoint(bad)).toBe(false);
	});
});

describe("Richter push channel", () => {
	let d1: ReturnType<typeof fakeD1>;
	const env = () => ({ DB: d1.db, DASHBOARD_HOST: "dash.example" }) as never;
	const devices = () => d1.sql.prepare("SELECT id, endpoint, label FROM push_subscriptions ORDER BY created_at").all() as { id: string; endpoint: string; label: string }[];
	const log = () => d1.sql.prepare("SELECT * FROM notification_log ORDER BY id").all() as Record<string, unknown>[];
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		d1 = fakeD1();
		for (const m of MIGRATIONS) d1.sql.exec(m);
		d1.sql.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('schema_version', ?)").run(String(MIGRATIONS.length));
		d1.sql.exec(`INSERT INTO notifications(id, name, type, config, enabled, apply_default, created_at) VALUES ('r', 'Richter', 'richter', '{}', 1, 0, 0)`);
		d1.sql.exec(`INSERT INTO monitor_notifications(monitor_id, notification_id) VALUES ('m1', 'r')`);
		fetchMock = vi.fn(async (req: Request) => (req.url.includes("gone") ? new Response("expired", { status: 410 }) : new Response(null, { status: 201 })));
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => vi.unstubAllGlobals());

	const register = async (endpoint: string, label = "Chrome on macOS") => {
		const b = await fakeBrowser(endpoint);
		const res = await admin.request("http://localhost/push/devices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint, keys: b.keys, label }) }, env());
		return { res, browser: b };
	};

	it("generates one VAPID key per deployment and never returns the private half", async () => {
		const a = (await (await admin.request("http://localhost/push", {}, env())).json()) as Record<string, unknown>;
		const b = (await (await admin.request("http://localhost/push", {}, env())).json()) as Record<string, unknown>;
		expect(b64urlDecode(a.public_key as string)).toHaveLength(65);
		expect(b.public_key).toBe(a.public_key);
		expect(JSON.stringify(a)).not.toMatch(/"d"/);
		expect(a.devices).toEqual([]);
	});

	it("registers devices idempotently, keyed by endpoint hash, and never returns the endpoint", async () => {
		const { res } = await register("https://web.push.apple.com/dev1", "Safari on iPhone (Home Screen app)");
		expect(res.status).toBe(201);
		const body = (await res.json()) as { id: string; devices: Record<string, unknown>[] };
		expect(body.id).toBe(await deviceId("https://web.push.apple.com/dev1"));
		expect(JSON.stringify(body)).not.toContain("web.push.apple.com");
		await register("https://web.push.apple.com/dev1", "Safari on iPhone (Home Screen app)");
		expect(devices()).toHaveLength(1);
		expect((await register("https://localhost/x")).res.status).toBe(400);
	});

	it("pushes alerts to every device, links to the monitor page, and removes devices the push service rejects", async () => {
		const ok = await register("https://fcm.googleapis.com/fcm/send/ok");
		await register("https://web.push.apple.com/gone");
		await notify(env(), { monitorId: "m1" }, { title: "🔴 API is DOWN", body: "HTTP 503", status: "down", name: "API", url: "https://api.example" });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const req = fetchMock.mock.calls.map((c) => c[0] as Request).find((r) => r.url.includes("/ok"))!;
		expect(req.headers.get("urgency")).toBe("high");
		const msg = JSON.parse(await decryptPush(new Uint8Array(await req.arrayBuffer()), ok.browser.privateKey, ok.browser.keys.p256dh, ok.browser.keys.auth));
		expect(msg).toMatchObject({ title: "🔴 API is DOWN", body: "HTTP 503", status: "down", url: "https://dash.example/monitors/m1" });
		expect(devices().map((d) => d.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/ok"]);
		expect(log()).toHaveLength(1);
		expect(log()[0]).toMatchObject({ channel_type: "richter", ok: 1 });
	});

	it("logs a failure when no device accepts it, and test sends report it", async () => {
		await notify(env(), { monitorId: "m1" }, { title: "t", body: "b", status: "down", name: "API" });
		expect(String(log()[0].error)).toMatch(/No devices registered/);
		await register("https://web.push.apple.com/gone");
		const t = (await (await admin.request("http://localhost/push/test", { method: "POST" }, env())).json()) as { ok: boolean; error: string; devices: unknown[] };
		expect(t.ok).toBe(false);
		expect(t.error).toMatch(/expired and were removed/);
		expect(t.devices).toEqual([]);
		const ch = (await (await admin.request("http://localhost/notifications/r/test", { method: "POST" }, env())).json()) as { ok: boolean };
		expect(ch.ok).toBe(false);
	});

	it("removes a device", async () => {
		const { res } = await register("https://web.push.apple.com/dev1");
		const { id } = (await res.json()) as { id: string };
		const del = (await (await admin.request(`http://localhost/push/devices/${id}`, { method: "DELETE" }, env())).json()) as { devices: unknown[] };
		expect(del.devices).toEqual([]);
		expect(devices()).toHaveLength(0);
	});
});
