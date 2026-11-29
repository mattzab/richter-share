/**
 * Calendar days in the deployment's timezone (Settings → Timezone, UTC when unset or invalid).
 * Daily uptime rows, status-page bars, "today" and incident-per-day attribution all use these, so
 * a new day (and a fresh bar) starts at local midnight rather than at UTC midnight.
 */
export const DAY_MS = 86_400_000;

const fmts = new Map<string, Intl.DateTimeFormat>();

/** A valid IANA zone name, or "UTC". */
export function zoneOrUtc(tz: string | null | undefined): string {
	if (!tz) return "UTC";
	if (fmts.has(tz)) return tz;
	try {
		partsFmt(tz);
		return tz;
	} catch {
		return "UTC";
	}
}

function partsFmt(tz: string): Intl.DateTimeFormat {
	let f = fmts.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
		fmts.set(tz, f);
	}
	return f;
}

function parts(ts: number, tz: string): { y: number; m: number; d: number; h: number; mi: number; s: number } {
	const o: Record<string, number> = {};
	for (const p of partsFmt(tz).formatToParts(new Date(ts))) if (p.type !== "literal") o[p.type] = Number(p.value);
	return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD of `ts` in `tz`. */
export function dayKey(ts: number, tz?: string | null): string {
	const z = zoneOrUtc(tz);
	if (z === "UTC") return new Date(ts).toISOString().slice(0, 10);
	const p = parts(ts, z);
	return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Local wall-clock minus UTC at `ts`, in ms (e.g. -7 h for Boise in winter). */
export function zoneOffset(ts: number, tz?: string | null): number {
	const z = zoneOrUtc(tz);
	if (z === "UTC") return 0;
	const p = parts(ts, z);
	const whole = ts - (((ts % 1000) + 1000) % 1000);
	return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - whole;
}

/** Epoch ms of local midnight starting the day that contains `ts`. */
export function dayStart(ts: number, tz?: string | null): number {
	const z = zoneOrUtc(tz);
	if (z === "UTC") return Math.floor(ts / DAY_MS) * DAY_MS;
	const key = dayKey(ts, z);
	const [y, m, d] = key.split("-").map(Number);
	const wall = Date.UTC(y, m - 1, d);
	// Two passes settle DST: the offset at midnight can differ from the offset at `ts`.
	let start = wall - zoneOffset(ts, z);
	start = wall - zoneOffset(start, z);
	// Zones whose DST jump skips midnight: the day starts at the first instant that is that day.
	while (dayKey(start, z) < key) start += 3600_000;
	return Math.min(start, ts);
}

/** Epoch ms of the next local midnight after `ts`. */
export function nextDayStart(ts: number, tz?: string | null): number {
	const start = dayStart(ts, tz);
	// 23–25 h days: jump past the end, then snap back to that day's midnight.
	return dayStart(start + DAY_MS + 3 * 3600_000, tz);
}

/** Calendar arithmetic on YYYY-MM-DD keys (timezone-free). */
export function addDays(day: string, n: number): string {
	const [y, m, d] = day.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The last `n` day keys ending with today, oldest first. */
export function lastDays(n: number, now: number, tz?: string | null): string[] {
	const today = dayKey(now, tz);
	return Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));
}

/** Split [from, to) into per-local-day minute chunks. */
export function minutesByDay(from: number, to: number, tz?: string | null): [string, number][] {
	const out: [string, number][] = [];
	for (let t = from; t < to; ) {
		const end = Math.min(nextDayStart(t, tz), to);
		out.push([dayKey(t, tz), (end - t) / 60_000]);
		t = end;
	}
	return out;
}
