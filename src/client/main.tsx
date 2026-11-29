import "./index.css";
import type { HostInfo } from "@shared/types";
import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, errorMessage } from "./api";
import { Logo } from "./components/logo";
import { applyTheme, getTheme } from "./lib/theme";

const DashboardApp = lazy(() => import("./dashboard/App"));
const PublicApp = lazy(() => import("./public/PublicApp"));

applyTheme(getTheme());

/**
 * Dashboard only: make it installable (Add to Home Screen on iPhone/iPad, Install app on Android),
 * which the built-in push channel needs on iOS. The public status page stays a plain page.
 * The manifest is fetched with credentials so it loads behind Cloudflare Access.
 */
let installed = false;
function installable() {
	if (installed) return;
	installed = true;
	const add = (tag: string, attrs: Record<string, string>) => {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
		document.head.appendChild(el);
	};
	add("link", { rel: "manifest", href: "/manifest.webmanifest", crossorigin: "use-credentials" });
	add("link", { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" });
	add("meta", { name: "theme-color", content: "#09090b" });
	add("meta", { name: "apple-mobile-web-app-title", content: "Richter" });
	add("meta", { name: "mobile-web-app-capable", content: "yes" });
	add("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
	if ("serviceWorker" in navigator && window.isSecureContext) {
		navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
		import("./lib/push").then((p) => p.refreshSubscription()).catch(() => undefined);
	}
}

function Splash({ error }: { error?: string }) {
	return (
		<div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
			<Logo className={error ? "size-10" : "size-10 animate-pulse"} />
			{error && (
				<div className="space-y-1">
					<p className="font-medium">Richter could not start</p>
					<p className="text-sm text-muted-foreground">{error}</p>
					<button type="button" className="text-sm text-primary hover:underline" onClick={() => location.reload()}>
						Reload
					</button>
				</div>
			)}
		</div>
	);
}

function Boot() {
	const [host, setHost] = useState<HostInfo>();
	const [error, setError] = useState<string>();
	useEffect(() => {
		api.get<HostInfo>("/api/whoami-host").then((h) => {
			if (h.mode !== "public") installable();
			setHost(h);
		}, (e) => setError(errorMessage(e)));
	}, []);
	if (!host) return <Splash error={error} />;
	return (
		<Suspense fallback={<Splash />}>{host.mode === "public" ? <PublicApp host={host} /> : <DashboardApp host={host} />}</Suspense>
	);
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<Boot />
	</StrictMode>,
);
