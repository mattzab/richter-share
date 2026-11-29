// Render the PWA / Home Screen icons from assets/app-icon.svg and public/favicon.svg.
// Run: node scripts/icons.mjs  (outputs to public/icons/)
import fs from "node:fs";
import { initWasm, Resvg } from "@resvg/resvg-wasm";

await initWasm(fs.readFileSync(new URL("../node_modules/@resvg/resvg-wasm/index_bg.wasm", import.meta.url)));
const app = fs.readFileSync(new URL("../assets/app-icon.svg", import.meta.url), "utf8");
// Android status-bar badge: white trace on transparent (Android uses only the alpha channel).
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M7 34h9l4-7 5 19 6.5-32 6 27 4-11 3.5 4H57" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const out = new URL("../public/icons/", import.meta.url);
fs.mkdirSync(out, { recursive: true });
const render = (svg, size) => new Resvg(svg, { fitTo: { mode: "width", value: size }, background: undefined }).render().asPng();
for (const [name, svg, size] of [
	["apple-touch-icon.png", app, 180],
	["icon-192.png", app, 192],
	["icon-512.png", app, 512],
	["maskable-512.png", app, 512],
	["badge-96.png", badge, 96],
]) {
	fs.writeFileSync(new URL(name, out), render(svg, size));
	console.log(name);
}
