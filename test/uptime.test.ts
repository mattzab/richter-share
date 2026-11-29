import { describe, expect, it } from "vitest";
import { periodUptime, uptime24h, uptimeWindows } from "../src/worker/monitors/uptime";

describe("periodUptime / uptimeWindows", () => {
	const today = "2026-10-30";
	const rows = [
		{ monitor_id: "m", day: "2026-09-01", up: 0, down: 1440, degraded: 0 }, // in 90d only
		{ monitor_id: "m", day: "2026-10-10", up: 0, down: 1440, degraded: 0 }, // in 30d and 90d
		{ monitor_id: "m", day: "2026-10-25", up: 720, down: 720, degraded: 0 }, // in 7d+
		{ monitor_id: "m", day: "2026-10-29", up: 1380, down: 60, degraded: 0 }, // yesterday
	];

	it("sums days after today-n, treating degraded as up", () => {
		expect(periodUptime(rows, 7, today)).toBeCloseTo((100 * (720 + 1380)) / (720 + 720 + 1380 + 60), 8);
		expect(periodUptime(rows, 30, today)).toBeCloseTo((100 * (720 + 1380)) / (1440 + 720 + 720 + 1380 + 60), 8);
		expect(periodUptime(rows, 90, today)).toBeCloseTo((100 * (720 + 1380)) / (1440 + 1440 + 720 + 720 + 1380 + 60), 8);
		expect(periodUptime([{ monitor_id: "m", day: "2026-10-29", up: 100, down: 0, degraded: 50 }], 7, today)).toBe(100);
		expect(periodUptime([], 7, today)).toBeNull();
	});

	it("weights yesterday for a rolling 24h window", () => {
		// 10:00:30 UTC: 13 hours 59.5 minutes of today have elapsed, so ~58.3% of yesterday counts.
		const now = Date.UTC(2026, 9, 30, 10, 0, 30);
		const { uptime } = uptime24h(rows, null, now, "UTC");
		const f = 1 - (now - Date.UTC(2026, 9, 30)) / 86_400_000;
		expect(uptime).toBeCloseTo(100 - (100 * f * 60) / (f * 1440), 8);
	});

	it("returns all four windows together", () => {
		const now = Date.UTC(2026, 9, 30, 10, 0, 30);
		const w = uptimeWindows(rows, now, "UTC");
		expect(w.d7).toBe(periodUptime(rows, 7, today));
		expect(w.d30).toBe(periodUptime(rows, 30, today));
		expect(w.d90).toBe(periodUptime(rows, 90, today));
		expect(w.h24).toBe(uptime24h(rows, null, now, "UTC").uptime);
	});
});
