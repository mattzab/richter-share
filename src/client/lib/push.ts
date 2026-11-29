// Browser side of the built-in "Richter" push channel: service worker, permission, and the
// Web Push subscription. Everything talks only to this deployment's own /api/admin/push.
import type { PushDevice } from "@shared/types";
import { admin } from "@/api";

export interface PushState {
	public_key: string;
	devices: PushDevice[];
}

const ua = () => navigator.userAgent;
export const isIOS = () => /iPhone|iPad|iPod/.test(ua()) || (ua().includes("Macintosh") && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/.test(ua());
export const isStandalone = () =>
	window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const pushSupported = () => window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const permission = (): NotificationPermission | "unsupported" => (pushSupported() ? Notification.permission : "unsupported");

/** "Chrome on macOS", "Safari on iPhone (Home Screen)", … */
export function deviceLabel(): string {
	const u = ua();
	const os = /iPhone/.test(u)
		? "iPhone"
		: /iPad/.test(u) || (u.includes("Macintosh") && navigator.maxTouchPoints > 1)
			? "iPad"
			: /Android/.test(u)
				? "Android"
				: /Mac OS X/.test(u)
					? "macOS"
					: /Windows/.test(u)
						? "Windows"
						: /CrOS/.test(u)
							? "ChromeOS"
							: /Linux/.test(u)
								? "Linux"
								: "Unknown OS";
	const browser = /Edg\//.test(u)
		? "Edge"
		: /Firefox\/|FxiOS/.test(u)
			? "Firefox"
			: /SamsungBrowser/.test(u)
				? "Samsung Internet"
				: /OPR\//.test(u)
					? "Opera"
					: /Chrome\/|CriOS/.test(u)
						? "Chrome"
						: /Safari\//.test(u)
							? "Safari"
							: "Browser";
	return `${browser} on ${os}${isStandalone() ? " (Home Screen app)" : ""}`;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
	const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
}

/** Same id the server derives: first 16 bytes of SHA-256(endpoint), hex. */
export async function endpointId(endpoint: string): Promise<string> {
	const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
	return Array.from(h.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function registration(): Promise<ServiceWorkerRegistration> {
	await navigator.serviceWorker.register("/sw.js", { scope: "/" });
	return navigator.serviceWorker.ready;
}

/** This browser's current push subscription id, if it has one. */
export async function currentDeviceId(): Promise<string | null> {
	if (!pushSupported()) return null;
	const reg = await navigator.serviceWorker.getRegistration("/");
	const sub = await reg?.pushManager.getSubscription();
	return sub ? endpointId(sub.endpoint) : null;
}

const LAST = "richter.push.endpoint";

async function save(sub: PushSubscription): Promise<PushState["devices"]> {
	const j = sub.toJSON();
	const r = await admin.post<{ devices: PushDevice[] }>("/push/devices", { endpoint: j.endpoint, keys: j.keys, label: deviceLabel() });
	localStorage.setItem(LAST, sub.endpoint);
	return r.devices;
}

/** Ask permission (must run from a tap), subscribe, and register this device with Richter. */
export async function enable(publicKey: string): Promise<PushDevice[]> {
	if (!pushSupported()) throw new Error("This browser can't receive push notifications.");
	const perm = await Notification.requestPermission();
	if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked for this site in the browser settings." : "Permission was not granted.");
	const reg = await registration();
	const key = b64urlToBytes(publicKey);
	let sub = await reg.pushManager.getSubscription();
	// A subscription made with a different server key (e.g. a reset database) can't be reused.
	if (sub && sub.options.applicationServerKey) {
		const old = new Uint8Array(sub.options.applicationServerKey);
		if (old.length !== key.length || old.some((b, i) => b !== key[i])) {
			await sub.unsubscribe();
			sub = null;
		}
	}
	sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
	return save(sub);
}

/** Stop push on this browser and remove it from Richter. */
export async function disable(): Promise<PushDevice[]> {
	const reg = await navigator.serviceWorker.getRegistration("/");
	const sub = await reg?.pushManager.getSubscription();
	let devices: PushDevice[] = [];
	if (sub) {
		devices = (await admin.del<{ devices: PushDevice[] }>(`/push/devices/${await endpointId(sub.endpoint)}`)).devices;
		await sub.unsubscribe().catch(() => undefined);
	}
	localStorage.removeItem(LAST);
	return devices;
}

/**
 * On dashboard load: if this browser already allowed notifications and the browser rotated its
 * subscription since we last saved it, register the new one (a write only when it changed).
 */
export async function refreshSubscription(): Promise<void> {
	if (!pushSupported() || Notification.permission !== "granted") return;
	const reg = await navigator.serviceWorker.getRegistration("/");
	const sub = await reg?.pushManager.getSubscription();
	if (!sub || localStorage.getItem(LAST) === sub.endpoint || !localStorage.getItem(LAST)) return;
	await save(sub);
}
