import { describe, expect, it } from "vitest";
import { addDays, dayKey, dayStart, lastDays, minutesByDay, nextDayStart, zoneOrUtc } from "../src/worker/monitors/days";
import { uptime24h } from "../src/worker/monitors/uptime";

const DEN = "America/Boise";
const iso = (t: number) => new Date(t).toISOString();

describe("local days", () => {
	it("starts Boise days at local midnight, not UTC midnight", () => {
		const evening = Date.UTC(2026, 10, 14, 3, 30); // Nov 13, 8:30 PM MST
		expect(dayKey(evening, DEN)).toBe("2026-11-13");
		expect(dayKey(evening, "UTC")).toBe("2026-11-14");
		expect(iso(dayStart(evening, DEN))).toBe("2026-11-13T07:00:00.000Z");
		expect(iso(nextDayStart(evening, DEN))).toBe("2026-11-14T07:00:00.000Z");
		expect(lastDays(3, evening, DEN)).toEqual(["2026-11-11", "2026-11-12", "2026-11-13"]);
	});
	it("splits minutes at local midnight", () => {
		// 8:06 AM Nov 12 MST to 1:00 AM Nov 13 MST.
		expect(minutesByDay(Date.UTC(2026, 10, 12, 15, 6), Date.UTC(2026, 10, 13, 8), DEN)).toEqual([
			["2026-11-12", 954],
			["2026-11-13", 60],
		]);
		expect(minutesByDay(Date.UTC(2026, 10, 12, 23), Date.UTC(2026, 10, 13, 1))).toEqual([
			["2026-11-12", 60],
			["2026-11-13", 60],
		]);
	});
	it("handles DST days and half-hour zones", () => {
		const spring = Date.UTC(2026, 2, 8, 18);
		expect(nextDayStart(spring, DEN) - dayStart(spring, DEN)).toBe(23 * 3600_000);
		const fall = Date.UTC(2026, 10, 1, 18);
		expect(nextDayStart(fall, DEN) - dayStart(fall, DEN)).toBe(25 * 3600_000);
		expect(iso(dayStart(Date.UTC(2026, 9, 4, 12), "Asia/Kolkata"))).toBe("2026-10-03T18:30:00.000Z");
		// Santiago skips midnight when DST starts: the day begins at 1:00 AM.
		expect(iso(dayStart(Date.UTC(2026, 8, 6, 12), "America/Santiago"))).toBe("2026-09-06T04:00:00.000Z");
	});
	it("falls back to UTC for unknown zones and does calendar math on keys", () => {
		expect(zoneOrUtc("Not/AZone")).toBe("UTC");
		expect(zoneOrUtc(null)).toBe("UTC");
		expect(zoneOrUtc(DEN)).toBe(DEN);
		expect(dayKey(Date.UTC(2026, 10, 14, 3), "Not/AZone")).toBe("2026-11-14");
		expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
	});
	it("weights yesterday by the local share of the 24 h window", () => {
		const now = Date.UTC(2026, 10, 13, 19); // noon MST: half of local yesterday is in the window
		const r = uptime24h(
			[
				{ monitor_id: "m", day: "2026-11-12", up: 0, down: 1440, degraded: 0 },
				{ monitor_id: "m", day: "2026-11-13", up: 720, down: 0, degraded: 0 },
			],
			null,
			now,
			DEN,
		);
		expect(r.uptime).toBeCloseTo(50, 5);
	});
});
