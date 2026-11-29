import { Card } from "@/components/ui/card";
import { formatUptime } from "@/lib/format";
import { uptimeColor } from "@/lib/status";
import { cn } from "@/lib/utils";

/** One uptime (or similar) stat tile, matching the dashboard monitor detail cards. */
export function UptimeStatCard({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
	return (
		<Card className="p-3">
			<p className="text-xs text-muted-foreground">{label}</p>
			<div className={cn("mt-1 text-lg font-semibold tabular-nums", className)}>{value}</div>
		</Card>
	);
}

/** The 24h / 7d / 30d / 90d uptime tiles shown on the dashboard and, when enabled, the public status page. */
export function UptimeStatCards({
	stats,
	className,
	id,
}: {
	stats: { label: string; value: number | null | undefined }[];
	className?: string;
	id?: string;
}) {
	return (
		<div id={id} className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", className)}>
			{stats.map(({ label, value }) => (
				<UptimeStatCard key={label} label={label} value={formatUptime(value)} className={uptimeColor(value)} />
			))}
		</div>
	);
}

export const ITEM_UPTIME_STATS = [
	{ label: "Uptime 24h", key: "uptime_24h" },
	{ label: "Uptime 7d", key: "uptime_7d" },
	{ label: "Uptime 30d", key: "uptime_30d" },
	{ label: "Uptime 90d", key: "uptime_90d" },
] as const;
