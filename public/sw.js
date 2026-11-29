/* Richter service worker: shows alerts from the built-in "Richter" push channel and opens the
 * dashboard page they are about. Plain JS on purpose (served as-is, never bundled) so its URL
 * and scope stay stable. No fetch handler: the dashboard always loads from the network. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
	let msg = {};
	try {
		msg = event.data ? event.data.json() : {};
	} catch {
		msg = { body: event.data ? event.data.text() : "" };
	}
	// iOS revokes push permission from apps that receive a push without showing a notification,
	// so always show one, even when the dashboard is open.
	event.waitUntil(
		self.registration.showNotification(msg.title || "Richter", {
			body: msg.body || "",
			icon: "/icons/icon-192.png",
			badge: "/icons/badge-96.png",
			timestamp: msg.time || Date.now(),
			requireInteraction: msg.status === "down",
			data: { url: msg.url || "/" },
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
	// Only ever open this deployment's own pages.
	const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const w of windows) {
				if (new URL(w.url).origin !== self.location.origin) continue;
				// Reuse the open dashboard (installed app on Android/iOS, or a tab) instead of a new window.
				const focused = "focus" in w ? await w.focus() : w;
				if (w.url !== url && "navigate" in focused) {
					try {
						return await focused.navigate(url);
					} catch {
						/* not controlled yet: fall through to openWindow */
					}
				} else return focused;
			}
			return self.clients.openWindow(url);
		})(),
	);
});

// The browser rotated the subscription: register the new one (best effort; the dashboard also
// re-registers it on its next load, and the dead one is removed on its first failed push).
self.addEventListener("pushsubscriptionchange", (event) => {
	const old = event.oldSubscription;
	const key = old && old.options && old.options.applicationServerKey;
	if (!key) return;
	event.waitUntil(
		(async () => {
			const sub = event.newSubscription || (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
			const j = sub.toJSON();
			await fetch("/api/admin/push/devices", {
				method: "POST",
				credentials: "same-origin",
				headers: { "content-type": "application/json", accept: "application/json" },
				body: JSON.stringify({ endpoint: j.endpoint, keys: j.keys, label: "Browser (renewed)" }),
			}).catch(() => undefined);
		})(),
	);
});
