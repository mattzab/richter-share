import { describe, expect, it } from "vitest";
import { evaluateHeartbeat, localDay } from "../src/worker/monitors/engine";
import { nextState } from "../src/worker/monitors/state";
import type { HeartbeatConfig } from "../src/shared/types";
import type { CheckResult } from "../src/worker/monitors/checks";

const midnightCfg: HeartbeatConfig = { period_s: 86400, grace_s: 0, reset: "midnight" };
const periodCfg: HeartbeatConfig = { period_s: 3600, grace_s: 300 };
const TZ = "America/Boise";
// 2026-11-12 07:00 UTC is calendar midnight in America/Boise (MST, UTC-7; DST has already ended).
const BOISE_MIDNIGHT = Date.UTC(2026, 10, 12, 7, 0, 0);

function raw(cfg: HeartbeatConfig, lastPing: number | null, now: number, upside = true, created = lastPing ?? now) {
	return evaluateHeartbeat(cfg, { last_ping_at: lastPing, created_at: created, upside_down: upside ? 1 : 0 }, now, TZ);
}

function status(outcome: CheckResult | null, upside = true, prev: "up" | "down" | "pending" = "up") {
	if (!outcome) return "pending";
	return nextState(
		{ prev, fail_streak: 0, down_checks: 0, retries: 0, upside_down: upside, max_latency_ms: null, resend_every: 0 },
		outcome,
		false,
	);
}

describe("localDay", () => {
	it("uses the named timezone, including America/Boise around a November midnight", () => {
		expect(localDay(BOISE_MIDNIGHT - 1, TZ)).toBe("2026-11-11");
		expect(localDay(BOISE_MIDNIGHT, TZ)).toBe("2026-11-12");
		expect(localDay(BOISE_MIDNIGHT, "UTC")).toBe("2026-11-12");
		expect(localDay(Date.UTC(2026, 10, 12, 0, 0, 0), TZ)).toBe("2026-11-11");
	});
});

describe("upside-down midnight heartbeat", () => {
	it("stays down after a ping before midnight, then goes up once the calendar day rolls", () => {
		// Last night's ping, 5:00 PM Mountain on Nov 11 = 00:00 UTC Nov 12.
		const ping = Date.UTC(2026, 10, 12, 0, 0, 0);
		const before = raw(midnightCfg, ping, BOISE_MIDNIGHT - 1);
		expect(before).toMatchObject({ ok: true, message: "Ping received today" });
		expect(status(before).status).toBe("down");

		const after = raw(midnightCfg, ping, BOISE_MIDNIGHT);
		expect(after).toMatchObject({ ok: false, message: "No ping received today" });
		const recovered = status(after, true, "down");
		expect(recovered.status).toBe("up");
		expect(recovered.transition).toBe("up");
	});

	it("a ping just after midnight keeps the monitor down for the rest of that local day", () => {
		const ping = BOISE_MIDNIGHT + 60_000; // 12:01 AM Mountain
		const later = Date.UTC(2026, 10, 13, 6, 59, 0); // 11:59 PM Mountain
		expect(status(raw(midnightCfg, ping, ping)).status).toBe("down");
		expect(status(raw(midnightCfg, ping, later)).status).toBe("down");
		expect(status(raw(midnightCfg, ping, Date.UTC(2026, 10, 13, 7, 0, 0)), true, "down").status).toBe("up");
	});

	it("never-pinged upside-down midnight is up immediately, not pending for period+grace", () => {
		const created = BOISE_MIDNIGHT - 5_000;
		const outcome = evaluateHeartbeat(midnightCfg, { last_ping_at: null, created_at: created, upside_down: 1 }, created + 1_000, TZ);
		expect(outcome).toEqual({ ok: false, latency_ms: null, message: "No ping received" });
		expect(status(outcome, true, "pending").status).toBe("up");
	});

	it("period-based upside-down still uses period and grace, including the pending window", () => {
		const created = 1_000_000;
		expect(raw(periodCfg, null, created + 60_000, true, created)).toBeNull();
		expect(status(raw(periodCfg, null, created + 60_000, true, created))).toBe("pending");

		const afterDeadline = raw(periodCfg, null, created + (3600 + 300) * 1000 + 1, true, created);
		expect(afterDeadline).toMatchObject({ ok: false, message: "No ping received yet" });
		expect(status(afterDeadline, true, "pending").status).toBe("up");

		const ping = created + 10_000;
		expect(status(raw(periodCfg, ping, ping + 30 * 60_000)).status).toBe("down"); // still inside period
		expect(raw(periodCfg, ping, ping + 62 * 60_000)).toMatchObject({ ok: true, degraded: true });
		expect(status(raw(periodCfg, ping, ping + 62 * 60_000)).status).toBe("down"); // grace: raw ok+degraded, still flipped down
		const expired = raw(periodCfg, ping, ping + (3600 + 300) * 1000 + 1);
		expect(expired?.ok).toBe(false);
		expect(status(expired, true, "down").status).toBe("up");
	});
});

describe("midnight heartbeat that reported a failure", () => {
	it("stays failed for the day, then goes back to waiting for a ping", () => {
		const at = Date.UTC(2026, 9, 30, 18, 0);
		const m = { last_ping_at: at, ping_failed: "exit 3", created_at: at - 86_400_000 };
		expect(evaluateHeartbeat({ period_s: 86_400, grace_s: 0, reset: "midnight" }, m, at + 60_000, "UTC")).toMatchObject({ ok: false, message: "exit 3" });
		expect(evaluateHeartbeat({ period_s: 86_400, grace_s: 0, reset: "midnight" }, m, at + 86_400_000, "UTC")).toMatchObject({ ok: false, message: "No ping received today" });
	});
});

describe("upside-down heartbeat that received a failure ping", () => {
	it("midnight reset: a /fail counts as a ping, so it stays down for the day", () => {
		const at = Date.UTC(2026, 9, 30, 18, 0);
		const m = { last_ping_at: at, ping_failed: "Job reported failure", created_at: at - 86_400_000, upside_down: 1 };
		expect(status(evaluateHeartbeat(midnightCfg, m, at + 60_000, "UTC"))).toMatchObject({ status: "down" });
		expect(status(evaluateHeartbeat(midnightCfg, m, at + 86_400_000, "UTC"), true, "down").status).toBe("up");
	});
	it("period reset: a /fail counts as a ping, so it stays down for the interval", () => {
		const at = Date.UTC(2026, 9, 30, 18, 0);
		const m = { last_ping_at: at, ping_failed: "Exit code 1", created_at: at - 86_400_000, upside_down: 1 };
		expect(status(evaluateHeartbeat(periodCfg, m, at + 60_000, "UTC")).status).toBe("down");
	});
});
