import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeD1 } from "./fake-env";

vi.mock("../src/worker/hub-client", () => ({ hub: vi.fn(), hubReload: vi.fn(async () => undefined), hubView: vi.fn() }));
import { MIGRATIONS } from "../src/worker/db";
import { notify, sendToChannel } from "../src/worker/notify";
import { admin } from "../src/worker/routes/admin";

function pushoverBodies(): Record<string, unknown>[] {
	return vi.mocked(fetch).mock.calls
		.filter(([url]) => String(url).includes("api.pushover.net"))
		.map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

/** Optional Pushover `device`: omitted/blank means all devices; otherwise passed through (comma-separated names allowed). */
describe("pushover device", () => {
	let d1: ReturnType<typeof fakeD1>;
	const env = () => ({ DB: d1.db, DASHBOARD_HOST: "dash.example" }) as never;

	beforeEach(() => {
		d1 = fakeD1();
		for (const m of MIGRATIONS) d1.sql.exec(m);
		d1.sql.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('schema_version', ?)").run(String(MIGRATIONS.length));
		vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
	});
	afterEach(() => vi.unstubAllGlobals());

	it("omits device when missing or blank, and sends a set or comma-separated value", async () => {
		const m = { title: "t", body: "b", status: "info" as const, name: "Richter", url: "https://dash.example" };
		await sendToChannel("pushover", { app_token: "a", user_key: "u" }, m);
		await sendToChannel("pushover", { app_token: "a", user_key: "u", device: "  " }, m);
		await sendToChannel("pushover", { app_token: "a", user_key: "u", device: "iphone" }, m);
		await sendToChannel("pushover", { app_token: "a", user_key: "u", device: " iphone,desktop " }, m);
		const bodies = pushoverBodies();
		expect(bodies).toHaveLength(4);
		expect(bodies[0]).not.toHaveProperty("device");
		expect(bodies[1]).not.toHaveProperty("device");
		expect(bodies[2]).toMatchObject({ token: "a", user: "u", title: "t", message: "b", device: "iphone" });
		expect(bodies[3]).toMatchObject({ device: "iphone,desktop" });
	});

	it("uses each channel's stored device for alerts and test sends, independently", async () => {
		d1.sql.exec(`INSERT INTO notifications(id, name, type, config, enabled, apply_default, created_at) VALUES
			('phone', 'Phone', 'pushover', '{"app_token":"a","user_key":"u","device":"iphone"}', 1, 0, 0),
			('all', 'All devices', 'pushover', '{"app_token":"a","user_key":"u"}', 1, 0, 0)`);
		d1.sql.exec(`INSERT INTO monitor_notifications(monitor_id, notification_id) VALUES ('m1', 'phone'), ('m1', 'all')`);
		await notify(env(), { monitorId: "m1" }, { title: "🔴 API is DOWN", body: "HTTP 503", status: "down", name: "API" });
		const devices = pushoverBodies().map((b) => b.device ?? null);
		expect(devices).toHaveLength(2);
		expect(devices).toContain("iphone");
		expect(devices).toContain(null);

		vi.mocked(fetch).mockClear();
		const r = await admin.request("http://localhost/notifications/phone/test", { method: "POST" }, env());
		expect(await r.json()).toEqual({ ok: true });
		expect(pushoverBodies()).toEqual([expect.objectContaining({ device: "iphone", title: "🔔 Richter test notification" })]);
	});
});
