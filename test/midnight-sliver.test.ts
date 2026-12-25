import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCtx, fakeD1 } from "./fake-env";

vi.mock("../src/worker/notify", () => ({ notify: vi.fn(async () => undefined) }));
vi.mock("../src/worker/seed", () => ({ seedOnce: vi.fn(async () => undefined) }));
vi.mock("../src/worker/beszel/keys", () => ({ getHubKey: vi.fn(async () => ({ publicSsh: "ssh-ed25519 test" })) }));
import { MIGRATIONS } from "../src/worker/db";
import { Hub } from "../src/worker/hub";
import { uptime24h } from "../src/worker/monitors/uptime";
import { dayKey } from "../src/worker/monitors/days";

const TZ = "America/Denver";
const MIN = 60_000;
// The cron fires on the minute, but the tick runs a few seconds later (system polls first).
const LAG = 6_835;

describe("midnight-reset heartbeat day rollover", () => {
	let d1: ReturnType<typeof fakeD1>;
	let dos: ReturnType<typeof fakeCtx>;
	let hub: Hub;
	const env = () => ({ DB: d1.db, PUBLIC_HOST: "status.test", DASHBOARD_HOST: "dash.test", SUBREQUEST_BUDGET: "40" }) as never;

	beforeEach(async () => {
		vi.useFakeTimers();
		d1 = fakeD1();
		dos = fakeCtx();
		for (const m of MIGRATIONS) d1.sql.exec(m);
		d1.sql.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('schema_version', ?)").run(String(MIGRATIONS.length));
		d1.sql.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('timezone', ?)").run(TZ);
	});
	afterEach(() => vi.useRealTimers());

	async function setup(start: number, upsideDown: boolean) {
		vi.setSystemTime(start);
		hub = new Hub(dos.ctx as never, env());
		await hub.view();
		d1.sql
			.prepare(
				`INSERT INTO monitors(id, name, type, config, interval_s, retries, retry_interval_s, timeout_ms, push_token, next_check_at, created_at, status, upside_down)
				 VALUES ('hb', 'Job', 'heartbeat', '{"period_s":86400,"grace_s":0,"reset":"midnight"}', 60, 0, 60, 10000, 'tok', ?, ?, 'pending', ?)`,
			)
			.run(start, start - 10 * 86_400_000, upsideDown ? 1 : 0);
		d1.sql
			.prepare(`INSERT INTO status_pages(id, slug, title, layout, is_default, created_at) VALUES ('p', 'main', 'Status', ?, 1, ?)`)
			.run(JSON.stringify([{ name: "Jobs", items: [{ kind: "monitor", id: "hb" }] }]), start);
		await hub.reload({ reseed: true });
	}

	/** Run cron ticks once a minute from `from` (exclusive) through `to` (inclusive), scheduled on the minute, executed LAG later. */
	async function ticks(from: number, to: number) {
		for (let t = Math.floor(from / MIN) * MIN + MIN; t <= to; t += MIN) {
			vi.setSystemTime(t + LAG);
			await hub.tick(t);
		}
	}
	async function ping(at: number) {
		vi.setSystemTime(at);
		expect((await hub.ping("tok", "ok", true, null, null)).status).toBe(200);
	}
	const daily = (day: string) => d1.sql.prepare("SELECT up, down, maint FROM monitor_daily WHERE monitor_id = 'hb' AND day = ?").get(day) as { up: number; down: number; maint: number } | undefined;
	async function live() {
		return (await hub.monitorState("hb"))!;
	}
	async function pageItem() {
		const page = JSON.parse((await hub.publicPage("status.test", "main"))!);
		return page.groups[0].items[0] as { uptime_24h: number | null; bars: { day: string; uptime: number | null }[] };
	}

	// Dec 23 2026 16:52 MT ping, midnight Dec 24 07:00Z.
	const DEC24_MIDNIGHT = Date.UTC(2026, 11, 24, 7, 0, 0);

	it("upside down: the day after a ping is 100% up, with no sliver of downtime after midnight", async () => {
		const start = Date.UTC(2026, 11, 23, 20, 0, 0); // 1 PM MT
		await setup(start, true);
		await ticks(start, Date.UTC(2026, 11, 23, 23, 52, 0));
		await ping(Date.UTC(2026, 11, 23, 23, 52, 48)); // 4:52 PM MT
		expect((await live()).live?.status).toBe("down");
		await ticks(Date.UTC(2026, 11, 23, 23, 53, 0), DEC24_MIDNIGHT - MIN);
		// First tick of Dec 24: scheduled 00:00:00, runs 00:00:06.835 MT.
		await ticks(DEC24_MIDNIGHT - MIN, DEC24_MIDNIGHT);
		expect((await live()).live?.status).toBe("up");
		const t1 = (await live()).today!;
		expect(t1.down).toBe(0);

		// Through Dec 24 and into Dec 25.
		await ticks(DEC24_MIDNIGHT, DEC24_MIDNIGHT + 86_400_000 + 8 * 60 * MIN);
		const d24 = daily("2026-12-24")!;
		expect(d24.down).toBe(0);
		expect(d24.up).toBeCloseTo(1440, 6);

		// The whole following day, the rolling 24h uptime reads 100%.
		for (const h of [1, 6, 8, 12, 18, 23]) {
			const now = DEC24_MIDNIGHT + 86_400_000 + h * 60 * MIN + 20_000;
			vi.setSystemTime(now);
			const item = await pageItem();
			expect(item.bars.find((b) => b.day === "2026-12-24")!.uptime).toBe(100);
			expect(item.uptime_24h).toBe(100);
			const ms = await live();
			const rows = [
				{ monitor_id: "hb", day: "2026-12-24", ...d24, degraded: 0 },
				{ monitor_id: "hb", day: dayKey(now, TZ), ...ms.today!, degraded: 0 },
			];
			expect(uptime24h(rows, null, now, TZ).uptime).toBe(100);
		}
	});

	it("normal: the new day counts as down from exactly midnight", async () => {
		const start = Date.UTC(2026, 11, 23, 20, 0, 0);
		await setup(start, false);
		await ticks(start, Date.UTC(2026, 11, 23, 23, 52, 0));
		await ping(Date.UTC(2026, 11, 23, 23, 52, 48));
		expect((await live()).live?.status).toBe("up");
		await ticks(Date.UTC(2026, 11, 23, 23, 53, 0), DEC24_MIDNIGHT - MIN);
		await ticks(DEC24_MIDNIGHT - MIN, DEC24_MIDNIGHT + 60 * MIN);
		expect((await live()).live?.status).toBe("down");
		const t = (await live()).today!;
		// 60 minutes plus the lag after 01:00, all down: nothing after midnight counted as up.
		expect(t.up).toBe(0);
		expect(t.down).toBeCloseTo(60 + LAG / MIN, 6);
	});

	it("upside down: a ping seconds after midnight leaves the time before it up", async () => {
		const start = Date.UTC(2026, 11, 23, 20, 0, 0);
		await setup(start, true);
		await ticks(start, Date.UTC(2026, 11, 23, 23, 52, 0));
		await ping(Date.UTC(2026, 11, 23, 23, 52, 48));
		await ticks(Date.UTC(2026, 11, 23, 23, 53, 0), DEC24_MIDNIGHT - MIN);
		await ping(DEC24_MIDNIGHT + 3_000); // before the first tick of the new day
		await ticks(DEC24_MIDNIGHT - MIN, DEC24_MIDNIGHT + 30 * MIN);
		const t = (await live()).today!;
		expect(t.up).toBeCloseTo(3_000 / MIN, 6);
	});

	for (const [label, midnight, pingAt] of [
		["spring forward", Date.UTC(2026, 2, 8, 7, 0, 0), Date.UTC(2026, 2, 8, 1, 0, 0)],
		["fall back", Date.UTC(2026, 10, 1, 6, 0, 0), Date.UTC(2026, 10, 1, 0, 0, 0)],
	] as const) {
		it(`upside down: no sliver across the ${label} DST change`, async () => {
			const start = pingAt - 6 * 60 * MIN;
			await setup(start, true);
			await ticks(start, pingAt - MIN);
			await ping(pingAt);
			expect((await live()).live?.status).toBe("down");
			await ticks(pingAt, midnight - MIN);
			await ticks(midnight - MIN, midnight + 2 * 60 * MIN);
			expect((await live()).live?.status).toBe("up");
			expect((await live()).today!.down).toBe(0);
		});
	}
});
