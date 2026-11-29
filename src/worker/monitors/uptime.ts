import { addDays, dayKey, dayStart, minutesByDay } from "./days";


/**
 * Heartbeat history is sparse: a checks row is only written when the status changes,
 * the (local) day rolls over, or HB_FLUSH_MS has passed. monitor_daily counts for heartbeats
 * are minutes spent in each state, attributed when the next row is written. These helpers
 * add the not-yet-attributed tail (time since the latest checks row) so uptime stays exact.
 */
export const HB_FLUSH_MS = 3600_000;
const DAY = 86_400_000;

export interface DailyCounts {
	monitor_id: string;
	day: string;
	up: number;
	down: number;
	degraded: number;
	latency_sum?: number;
	latency_n?: number;
}

export interface LatestCheck {
	ts: number;
	status: number;
}

/** Minutes of the current local day not yet written to monitor_daily for a heartbeat. */
export function heartbeatTail(m: { type: string; paused?: number | boolean }, latest: LatestCheck | null | undefined, now = Date.now(), tz?: string | null): { status: number; minutes: number } | null {
	if (m.type !== "heartbeat" || m.paused || !latest) return null;
	const midnight = dayStart(now, tz);
	const from = Math.max(latest.ts, midnight, now - 2 * HB_FLUSH_MS);
	const minutes = Math.max(0, (now - from) / 60_000);
	return minutes > 0 ? { status: latest.status, minutes } : null;
}

/** Split [from, to) into per-day minute chunks (local days in `tz`, UTC when omitted). */
export { minutesByDay };

/**
 * Approximate rolling-24h uptime from today's and yesterday's monitor_daily rows:
 * yesterday is weighted by the share of it that falls inside the window.
 */
export function uptime24h(rows: DailyCounts[], tail: { status: number; minutes: number } | null, now = Date.now(), tz?: string | null): { uptime: number | null; latency: number | null } {
	const today = dayKey(now, tz);
	const yesterday = addDays(today, -1);
	const f = Math.max(0, 1 - (now - dayStart(now, tz)) / DAY);
	let down = 0;
	let total = 0;
	let latSum = 0;
	let latN = 0;
	for (const r of rows) {
		const w = r.day === today ? 1 : r.day === yesterday ? f : 0;
		if (!w) continue;
		down += w * r.down;
		total += w * (r.up + r.degraded + r.down);
		latSum += w * (r.latency_sum ?? 0);
		latN += w * (r.latency_n ?? 0);
	}
	if (tail && tail.status !== 3) {
		total += tail.minutes;
		if (tail.status === 0) down += tail.minutes;
	}
	return { uptime: total > 0 ? 100 - (100 * down) / total : null, latency: latN > 0 ? Math.round(latSum / latN) : null };
}

/** Rolling n-day uptime from daily minute counts (days after today-n, inclusive of today). Maintenance is excluded. */
export function periodUptime(rows: Pick<DailyCounts, "day" | "up" | "down" | "degraded">[], n: number, today: string): number | null {
	const from = addDays(today, -n);
	let up = 0;
	let down = 0;
	for (const r of rows) if (r.day > from) {
		up += r.up + r.degraded;
		down += r.down;
	}
	return up + down ? (100 * up) / (up + down) : null;
}

/** 24h / 7d / 30d / 90d uptime from already-loaded daily rows (no extra reads). `degraded` is optional (systems). */
export function uptimeWindows(
	rows: { day: string; up: number; down: number; degraded?: number }[],
	now: number,
	tz?: string | null,
): { h24: number | null; d7: number | null; d30: number | null; d90: number | null } {
	const today = dayKey(now, tz);
	const counts: DailyCounts[] = rows.map((r) => ({ monitor_id: "", day: r.day, up: r.up, down: r.down, degraded: r.degraded ?? 0 }));
	return {
		h24: uptime24h(counts, null, now, tz).uptime,
		d7: periodUptime(counts, 7, today),
		d30: periodUptime(counts, 30, today),
		d90: periodUptime(counts, 90, today),
	};
}
