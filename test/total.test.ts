import { describe, expect, it } from "vitest";
import { buildTotal } from "../src/shared/total";
import type { DayBar, PublicItem } from "../src/shared/types";

const days = ["2026-11-11", "2026-11-12", "2026-11-13"];
const item = (kind: "monitor" | "system", id: string, name: string, status: PublicItem["status"], uptime_90d: number | null): PublicItem => ({
	kind,
	id,
	name,
	status,
	url: null,
	type: kind === "system" ? "system" : "http",
	uptime_90d,
	bars: [],
});
const bars = (xs: [number | null, number][]): DayBar[] => xs.map(([uptime, incidents], i) => ({ day: days[i], uptime, incidents }));

describe("Total row", () => {
	const a = item("monitor", "a", "Site", "up", 99);
	const b = item("system", "b", "Server", "up", 97);
	const c = item("monitor", "c", "Job", "up", null);
	const full = new Map([
		["monitor:a", bars([[100, 0], [40, 1], [100, 0]])],
		["system:b", bars([[null, 0], [99.5, 0], [100, 0]])],
		// c: on the page but without bars (e.g. a system with uptime off)
	]);

	it("colors each day by the worst item, averages uptime over items with data and lists items with issues", () => {
		const t = buildTotal([a, b, c], full, days);
		expect(t.name).toBe("Total");
		expect(t.bars.map((x) => x.day)).toEqual(days);
		expect(t.bars[0]).toEqual({ day: days[0], uptime: 100, worst: 100, incidents: 0, issues: [] });
		expect(t.bars[1].worst).toBe(40);
		expect(t.bars[1].uptime).toBeCloseTo((40 + 99.5) / 2, 6);
		expect(t.bars[1].issues).toEqual(["Site", "Server"]);
		expect(t.bars[1].incidents).toBe(1);
		expect(t.bars[2].issues).toEqual([]);
		expect(t.incidents).toBe(1);
		expect(t.uptime_90d).toBeCloseTo(98, 6);
		expect(t.status).toBe("up");
	});

	it("is empty only where no item has data, and counts an item listed twice once", () => {
		const t = buildTotal([a, a], new Map([["monitor:a", bars([[null, 0], [50, 2], [100, 0]])]]), days);
		expect(t.bars[0].uptime).toBeNull();
		expect(t.bars[0].worst).toBeNull();
		expect(t.incidents).toBe(2);
		expect(buildTotal([], new Map(), days)).toMatchObject({ uptime_90d: null, incidents: 0, status: "up" });
	});

	it("shows the worst current status", () => {
		expect(buildTotal([a, { ...b, status: "degraded" }], full, days).status).toBe("degraded");
		expect(buildTotal([{ ...a, status: "down" }, { ...b, status: "degraded" }], full, days).status).toBe("down");
		expect(buildTotal([a, { ...c, status: "maintenance" }], full, days).status).toBe("maintenance");
		expect(buildTotal([a, { ...c, status: "paused" }], full, days).status).toBe("up");
	});

	it("averages the items' 24h / 7d / 30d uptime like the 90-day figure, counting a repeated item once", () => {
		const x = { ...a, uptime_24h: 80, uptime_7d: 90, uptime_30d: null };
		const y = { ...b, uptime_24h: 100, uptime_7d: null, uptime_30d: 95 };
		const t = buildTotal([x, y, c, x], full, days);
		expect(t.uptime_24h).toBeCloseTo(90, 6);
		expect(t.uptime_7d).toBeCloseTo(90, 6);
		expect(t.uptime_30d).toBeCloseTo(95, 6);
		expect(buildTotal([a], full, days)).toMatchObject({ uptime_24h: null, uptime_7d: null, uptime_30d: null });
	});
});
