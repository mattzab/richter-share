import type { DayBar, PublicItem, PublicTotal, TotalDayBar } from "./types";

/** A day counts as having issues below this uptime (the first non-green bar color). */
export const ISSUE_BELOW = 99.9;

/**
 * The status page's optional "Total" row: every displayed item combined into one 90-day bar row.
 * A day's bar is colored by the worst item that day (`worst`); `uptime` is the average of the
 * items with data, `issues` names the items that had downtime or incidents. Incidents are summed.
 * Items listed in more than one group count once. `fullBars` are the 90-day bars per item
 * (`kind:id`), used even when the page hides bars so the uptime % stays right.
 */
export function buildTotal(items: PublicItem[], fullBars: Map<string, DayBar[]>, days: string[], name = "Total"): PublicTotal {
	const seen = new Set<string>();
	const uniq = items.filter((i) => {
		const k = `${i.kind}:${i.id}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	const byItem = uniq.map((i) => ({ name: i.name, bars: new Map((fullBars.get(`${i.kind}:${i.id}`) ?? []).map((b) => [b.day, b])) }));
	let incidents = 0;
	const bars: TotalDayBar[] = days.map((day) => {
		let sum = 0;
		let n = 0;
		let worst: number | null = null;
		let inc = 0;
		const issues: string[] = [];
		for (const it of byItem) {
			const b = it.bars.get(day);
			if (!b) continue;
			inc += b.incidents;
			if (b.uptime != null) {
				sum += b.uptime;
				n++;
				worst = worst == null ? b.uptime : Math.min(worst, b.uptime);
			}
			if ((b.uptime != null && b.uptime < ISSUE_BELOW) || b.incidents > 0) issues.push(it.name);
		}
		incidents += inc;
		return { day, uptime: n ? sum / n : null, worst, incidents: inc, issues };
	});
	// Period stats: each is the average of the items that have that figure, the same way uptime_90d is averaged.
	const avg = (k: "uptime_24h" | "uptime_7d" | "uptime_30d") => {
		const xs = uniq.map((i) => i[k]).filter((u): u is number => u != null);
		return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
	};
	const ups = uniq.map((i) => i.uptime_90d).filter((u): u is number => u != null);
	const st = uniq.map((i) => i.status);
	const status: PublicTotal["status"] = st.includes("down") ? "down" : st.includes("degraded") ? "degraded" : st.includes("maintenance") ? "maintenance" : "up";
	return { name, status, uptime_90d: ups.length ? ups.reduce((a, b) => a + b, 0) / ups.length : null, uptime_24h: avg("uptime_24h"), uptime_7d: avg("uptime_7d"), uptime_30d: avg("uptime_30d"), incidents, bars };
}
