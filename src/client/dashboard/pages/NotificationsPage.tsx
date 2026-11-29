import { NOTIFICATION_FIELDS, type NotificationChannel, type NotificationLogEntry, type NotificationType, type PushDevice } from "@shared/types";
import { Bell, BellOff, BellRing, CheckCircle2, Eye, EyeOff, History, Pencil, Plus, Send, Smartphone, Trash2, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { admin, ApiError, errorMessage } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { EmptyState, ErrorState } from "@/components/ui/empty-state";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PageHeader, Table, Td, Th, Tr } from "@/components/ui/page";
import { TableSkeleton } from "@/components/ui/skeleton";
import { Switch, SwitchRow } from "@/components/ui/switch";
import { useAction, useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import * as push from "@/lib/push";
import { useApi, useDocumentTitle } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useCanEdit } from "@/dashboard/role";

const TYPE_LABEL: Record<NotificationType, string> = {
	richter: "Richter (browser push)",
	discord: "Discord",
	slack: "Slack",
	telegram: "Telegram",
	ntfy: "ntfy",
	gotify: "Gotify",
	pushover: "Pushover",
	webhook: "Webhook",
};
const TYPES = Object.keys(NOTIFICATION_FIELDS) as NotificationType[];

export function NotificationsPage() {
	useDocumentTitle("Notifications · Richter");
	const { data, error, loading, reload, setData } = useApi<NotificationChannel[]>("/api/admin/notifications");
	const [editing, setEditing] = useState<NotificationChannel | "new" | null>(null);
	const confirm = useConfirm();
	const toast = useToast();
	const { run, busy } = useAction();
	const [logGen, setLogGen] = useState(0);
	const canEdit = useCanEdit();

	const patch = async (c: NotificationChannel, body: Partial<NotificationChannel>) => {
		setData((xs) => xs?.map((x) => (x.id === c.id ? { ...x, ...body } : x)));
		const r = await run(`patch-${c.id}`, () => admin.patch<NotificationChannel>(`/notifications/${c.id}`, body));
		if (!r) reload();
	};

	return (
		<>
			<PageHeader
				title="Notifications"
				description="Channels that receive monitor and system alerts. Default channels are pre-selected on new monitors and systems."
				actions={
					canEdit && (
						<Button onClick={() => setEditing("new")}>
							<Plus /> Add channel
						</Button>
					)
				}
			/>
			{error && !data && <ErrorState error={error} onRetry={reload} />}
			{loading && !data ? (
				<Card>
					<TableSkeleton rows={3} cols={5} />
				</Card>
			) : data && data.length === 0 ? (
				<Card>
					<EmptyState
						icon={Bell}
						title="No notification channels"
						action={
							canEdit && (
								<Button onClick={() => setEditing("new")}>
									<Plus /> Add a channel
								</Button>
							)
						}
					>
						Send alerts as notifications on this browser or your phone with the built-in Richter channel, or to Discord, Slack, Telegram, ntfy, Gotify, Pushover or any webhook when a monitor goes down or a server crosses a threshold.
					</EmptyState>
				</Card>
			) : data ? (
				<Card className="overflow-hidden">
					<Table>
						<thead className="border-b bg-muted/30">
							<tr>
								<Th className="pl-4">Name</Th>
								<Th>Type</Th>
								<Th>Enabled</Th>
								<Th>Default</Th>
								{canEdit && <Th className="pr-4 text-right">Actions</Th>}
							</tr>
						</thead>
						<tbody>
							{data.map((c) => (
								<Tr key={c.id}>
									<Td className="pl-4 font-medium">{c.name}</Td>
									<Td>
										<Badge>{TYPE_LABEL[c.type] ?? c.type}</Badge>
									</Td>
									<Td>
										<Switch checked={c.enabled} onCheckedChange={(v) => patch(c, { enabled: v })} aria-label="Enabled" disabled={!canEdit} />
									</Td>
									<Td>
										<Switch checked={c.apply_default} onCheckedChange={(v) => patch(c, { apply_default: v })} aria-label="Default" disabled={!canEdit} />
									</Td>
									{canEdit && <Td className="pr-4">
										<div className="flex justify-end gap-1">
											<Button
												variant="outline"
												size="sm"
												loading={busy === `test-${c.id}`}
												onClick={async () => {
													const r = await run(`test-${c.id}`, () => admin.post<{ ok: boolean; error?: string }>(`/notifications/${c.id}/test`));
													if (r) setLogGen((g) => g + 1);
													if (r?.ok) toast.success("Test notification sent", `Check ${c.name}.`);
													else if (r) toast.error("Test failed", r.error);
												}}
											>
												<Send /> Send test
											</Button>
											<Button variant="ghost" size="icon-sm" onClick={() => setEditing(c)} aria-label="Edit">
												<Pencil />
											</Button>
											<Button
												variant="ghost"
												size="icon-sm"
												className="hover:text-destructive"
												aria-label="Delete"
												onClick={async () => {
													if (await confirm({ title: `Delete “${c.name}”?`, description: "Monitors and systems using it will stop notifying through it.", confirmLabel: "Delete", destructive: true }))
														if (await run("del", () => admin.del(`/notifications/${c.id}`), "Channel deleted")) reload();
												}}
											>
												<Trash2 />
											</Button>
										</div>
									</Td>}
								</Tr>
							))}
						</tbody>
					</Table>
				</Card>
			) : null}
			<NotificationLog gen={logGen} />
			<ChannelDialog
				value={editing}
				onClose={() => setEditing(null)}
				onSaved={() => {
					setEditing(null);
					reload();
				}}
			/>
		</>
	);
}

interface Draft {
	name: string;
	type: NotificationType;
	config: Record<string, string>;
	enabled: boolean;
	apply_default: boolean;
	apply_existing?: boolean;
}

function ChannelDialog({ value, onClose, onSaved }: { value: NotificationChannel | "new" | null; onClose: () => void; onSaved: () => void }) {
	const toast = useToast();
	const [d, setD] = useState<Draft>();
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [reveal, setReveal] = useState<Record<string, boolean>>({});
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (value == null) return;
		setErrors({});
		setReveal({});
		setD(value === "new" ? { name: "", type: "richter", config: {}, enabled: true, apply_default: false } : { name: value.name, type: value.type, config: { ...value.config }, enabled: value.enabled, apply_default: value.apply_default });
	}, [value]);

	if (!d) return null;
	const fields = NOTIFICATION_FIELDS[d.type] ?? [];

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const errs: Record<string, string> = {};
		if (!d.name.trim()) errs.name = "Required";
		for (const f of fields) if (f.required && !d.config[f.key]?.trim()) errs[f.key] = "Required";
		setErrors(errs);
		if (Object.keys(errs).length) return;
		// Only send keys that belong to this type, without empty strings.
		const config = Object.fromEntries(fields.filter((f) => d.config[f.key]?.trim()).map((f) => [f.key, d.config[f.key].trim()]));
		setSaving(true);
		try {
			const body = { ...d, name: d.name.trim(), config };
			if (value === "new") await admin.post("/notifications", body);
			else await admin.patch(`/notifications/${(value as NotificationChannel).id}`, body);
			toast.success("Channel saved");
			onSaved();
		} catch (err) {
			if (err instanceof ApiError && err.field) setErrors({ [err.field.replace(/^config\./, "")]: err.message });
			toast.error("Could not save channel", errorMessage(err));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={value != null} onOpenChange={(o) => !o && onClose()}>
			<DialogContent>
				<form onSubmit={submit} className="contents">
					<DialogHeader title={value === "new" ? "Add notification channel" : `Edit ${d.name}`} />
					<DialogBody className="space-y-4">
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label="Name" error={errors.name}>
								<Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={d.type === "richter" ? "Phone alerts" : "Ops Discord"} autoFocus />
							</Field>
							<Field label="Type">
								<Select value={d.type} onChange={(e) => setD({ ...d, type: e.target.value as NotificationType })} disabled={value !== "new"}>
									{TYPES.map((t) => (
										<option key={t} value={t}>
											{TYPE_LABEL[t] ?? t}
										</option>
									))}
								</Select>
							</Field>
						</div>
						{fields.map((f) => {
							const v = d.config[f.key] ?? "";
							const setV = (val: string) => setD({ ...d, config: { ...d.config, [f.key]: val } });
							return (
								<Field key={`${d.type}-${f.key}`} label={`${f.label}${f.required ? "" : " (optional)"}`} hint={f.hint} error={errors[f.key]}>
									{f.key === "body_template" ? (
										<Textarea value={v} onChange={(e) => setV(e.target.value)} placeholder={f.placeholder} rows={3} className="font-mono text-xs" />
									) : (
										<div className="relative">
											<Input
												type={f.secret && !reveal[f.key] ? "password" : "text"}
												value={v}
												onChange={(e) => setV(e.target.value)}
												placeholder={f.placeholder}
												autoComplete="off"
												className={f.secret ? "pr-9" : undefined}
											/>
											{f.secret && (
												<button
													type="button"
													onClick={() => setReveal((r) => ({ ...r, [f.key]: !r[f.key] }))}
													className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
													aria-label={reveal[f.key] ? "Hide" : "Show"}
												>
													{reveal[f.key] ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
												</button>
											)}
										</div>
									)}
								</Field>
							);
						})}
						{d.type === "richter" && <PushDevices />}
						{d.type === "webhook" && (
							<p className="text-xs text-muted-foreground">
								Template variables: <code className="font-mono">{"{{name}} {{status}} {{message}} {{url}} {{time}}"}</code>. Without a template the JSON event is posted.
							</p>
						)}
						<div className="divide-y rounded-lg border px-3">
							<SwitchRow label="Enabled" checked={d.enabled} onCheckedChange={(v) => setD({ ...d, enabled: v })} />
							<SwitchRow label="Default channel" description="Pre-selected on new monitors and systems." checked={d.apply_default} onCheckedChange={(v) => setD({ ...d, apply_default: v })} />
							<SwitchRow label="Apply to all existing" description="Attach this channel to every current monitor and system on save." checked={!!d.apply_existing} onCheckedChange={(v) => setD({ ...d, apply_existing: v })} />
						</div>
					</DialogBody>
					<DialogFooter>
						<Button variant="outline" onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" loading={saving}>
							Save
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/**
 * Built-in "Richter" channel: register this browser/phone for Web Push, list registered devices,
 * send a test. Devices receive alerts from every Richter channel; nothing to configure.
 */
function PushDevices() {
	const toast = useToast();
	const [state, setState] = useState<push.PushState>();
	const [current, setCurrent] = useState<string | null>(null);
	const [perm, setPerm] = useState(push.permission());
	const [busy, setBusy] = useState<string | null>(null);

	const load = useCallback(async () => {
		try {
			const [s, id] = await Promise.all([admin.get<push.PushState>("/push"), push.currentDeviceId().catch(() => null)]);
			setState(s);
			setCurrent(id);
		} catch (e) {
			toast.error("Could not load devices", errorMessage(e));
		}
	}, [toast]);
	useEffect(() => {
		load();
	}, [load]);

	const act = async (key: string, fn: () => Promise<PushDevice[] | void>, ok?: string) => {
		setBusy(key);
		try {
			const devices = await fn();
			if (devices) setState((s) => (s ? { ...s, devices } : s));
			setCurrent(await push.currentDeviceId().catch(() => null));
			if (ok) toast.success(ok);
		} catch (e) {
			toast.error("Notifications", errorMessage(e));
		} finally {
			setPerm(push.permission());
			setBusy(null);
		}
	};

	const devices = state?.devices ?? [];
	const here = !!current && devices.some((x) => x.id === current);
	const needsHomeScreen = push.isIOS() && !push.isStandalone();

	return (
		<div className="space-y-3 rounded-lg border p-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="text-sm">
					{perm === "unsupported" ? (
						<span className="text-muted-foreground">
							{needsHomeScreen ? "On iPhone and iPad, add Richter to your Home Screen first (steps below)." : "This browser can't receive push notifications."}
						</span>
					) : perm === "denied" ? (
						<span className="text-destructive">Notifications are blocked for this site. Allow them in your browser's site settings, then reload.</span>
					) : here ? (
						<span className="inline-flex items-center gap-1.5 font-medium text-emerald-500">
							<BellRing className="size-4" /> This device is receiving notifications
						</span>
					) : (
						<span className="text-muted-foreground">This device isn't receiving notifications yet.</span>
					)}
				</div>
				{perm !== "unsupported" && perm !== "denied" && state &&
					(here ? (
						<Button variant="outline" size="sm" loading={busy === "off"} onClick={() => act("off", push.disable, "Notifications turned off on this device")}>
							<BellOff /> Turn off on this device
						</Button>
					) : (
						<Button size="sm" loading={busy === "on"} onClick={() => act("on", () => push.enable(state.public_key), "Notifications enabled on this device")}>
							<Bell /> Enable notifications on this device
						</Button>
					))}
			</div>

			<div>
				<div className="mb-1 text-xs font-medium text-muted-foreground">Devices ({devices.length})</div>
				{!state ? (
					<div className="text-xs text-muted-foreground">Loading…</div>
				) : devices.length === 0 ? (
					<div className="text-xs text-muted-foreground">No devices yet.</div>
				) : (
					<ul className="divide-y rounded-md border">
						{devices.map((x) => (
							<li key={x.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
								<Smartphone className="size-4 shrink-0 text-muted-foreground" />
								<div className="min-w-0 flex-1">
									<div className="truncate">
										{x.label} {x.id === current && <Badge className="ml-1">This device</Badge>}
									</div>
									<div className="truncate text-xs text-muted-foreground">
										Added {formatDateTime(x.created_at)}
										{x.created_by ? ` by ${x.created_by}` : ""}
									</div>
								</div>
								<Button
									variant="ghost"
									size="icon-sm"
									className="hover:text-destructive"
									aria-label={`Remove ${x.label}`}
									loading={busy === `rm-${x.id}`}
									onClick={() =>
										act(
											`rm-${x.id}`,
											async () => (x.id === current ? push.disable() : (await admin.del<{ devices: PushDevice[] }>(`/push/devices/${x.id}`)).devices),
											"Device removed",
										)
									}
								>
									<Trash2 />
								</Button>
							</li>
						))}
					</ul>
				)}
			</div>

			<Button
				variant="outline"
				size="sm"
				disabled={!devices.length}
				loading={busy === "test"}
				onClick={async () => {
					setBusy("test");
					try {
						const r = await admin.post<{ ok: boolean; error?: string; sent?: number; devices: PushDevice[] }>("/push/test");
						setState((s) => (s ? { ...s, devices: r.devices } : s));
						if (r.ok) toast.success("Test notification sent", `Delivered to ${r.sent} device${r.sent === 1 ? "" : "s"}.`);
						else toast.error("Test failed", r.error);
					} catch (e) {
						toast.error("Test failed", errorMessage(e));
					} finally {
						setBusy(null);
					}
				}}
			>
				<Send /> Send test notification
			</Button>

			<div className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
				<p className="font-medium text-foreground">On a phone</p>
				<p>
					<span className="font-medium">iPhone / iPad:</span> open Richter in Safari, tap Share, then Add to Home Screen. Open Richter from the new icon and tap Enable notifications there
					(iOS 16.4 or later; iOS only delivers notifications to Home Screen apps).
				</p>
				<p>
					<span className="font-medium">Android:</span> in Chrome, tap ⋮ and choose Add to Home screen or Install app. Open Richter from the icon and tap Enable notifications (it also works in a browser
					tab, but the installed app is more reliable).
				</p>
				<p>
					<span className="font-medium">Computer:</span> just tap Enable notifications. Every registered device gets alerts from all Richter channels.
				</p>
			</div>
		</div>
	);
}

const LOG_PAGE = 50;

/** Every send to every channel (alerts and tests), newest first, kept 90 days. */
function NotificationLog({ gen }: { gen: number }) {
	const [entries, setEntries] = useState<NotificationLogEntry[]>();
	const [more, setMore] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<Error>();

	const load = useCallback(async (before?: number) => {
		setLoading(true);
		try {
			const r = await admin.get<{ entries: NotificationLogEntry[]; more: boolean }>(`/notification-log?limit=${LOG_PAGE}${before ? `&before=${before}` : ""}`);
			setEntries((xs) => (before && xs ? [...xs, ...r.entries] : r.entries));
			setMore(r.more);
			setError(undefined);
		} catch (e) {
			setError(e as Error);
		} finally {
			setLoading(false);
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load, gen]);

	return (
		<Card className="mt-6 overflow-hidden">
			<CardHeader className="pb-3">
				<CardTitle className="flex items-center gap-2">
					<History className="size-4 text-muted-foreground" /> Notification log
				</CardTitle>
				<CardDescription>Every notification sent to each channel, including tests. Kept for 90 days.</CardDescription>
			</CardHeader>
			{error && !entries ? (
				<ErrorState error={error} onRetry={() => load()} />
			) : !entries ? (
				<TableSkeleton rows={4} cols={5} />
			) : entries.length === 0 ? (
				<p className="border-t px-4 py-8 text-center text-sm text-muted-foreground">No notifications sent yet.</p>
			) : (
				<>
					<div className="overflow-x-auto border-t">
						<Table>
							<thead className="border-b bg-muted/30">
								<tr>
									<Th className="pl-4">Time</Th>
									<Th>Channel</Th>
									<Th>Notification</Th>
									<Th>About</Th>
									<Th className="pr-4">Result</Th>
								</tr>
							</thead>
							<tbody>
								{entries.map((e) => (
									<Tr key={e.id}>
										<Td className="whitespace-nowrap pl-4 align-top text-xs tabular-nums text-muted-foreground">{formatDateTime(e.ts)}</Td>
										<Td className="align-top">
											<div className="whitespace-nowrap font-medium">{e.channel_name}</div>
											<Badge className="mt-1">{TYPE_LABEL[e.channel_type as NotificationType] ?? e.channel_type}</Badge>
										</Td>
										<Td className="min-w-56 max-w-md align-top">
											<div className="font-medium">{e.title}</div>
											<div className="line-clamp-2 text-xs text-muted-foreground" title={e.body}>
												{e.body}
											</div>
										</Td>
										<Td className="whitespace-nowrap align-top">
											<LogTarget e={e} />
										</Td>
										<Td className="pr-4 align-top">
											{e.ok ? (
												<span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-emerald-600 dark:text-emerald-400">
													<CheckCircle2 className="size-3.5" /> Sent
												</span>
											) : (
												<div className="max-w-xs">
													<span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-destructive">
														<XCircle className="size-3.5" /> Failed
													</span>
													{e.error && (
														<div className="line-clamp-2 break-all font-mono text-[11px] text-muted-foreground" title={e.error}>
															{e.error}
														</div>
													)}
												</div>
											)}
										</Td>
									</Tr>
								))}
							</tbody>
						</Table>
					</div>
					{more && (
						<div className="flex justify-center border-t p-3">
							<Button variant="outline" size="sm" loading={loading} onClick={() => load(entries[entries.length - 1]?.id)}>
								Load more
							</Button>
						</div>
					)}
				</>
			)}
		</Card>
	);
}

function LogTarget({ e }: { e: NotificationLogEntry }) {
	if (e.target_kind === "test") return <span className="text-xs text-muted-foreground">Test send</span>;
	const kind = e.target_kind === "monitor" ? "Monitor" : "System";
	const href = e.target_id ? `/${e.target_kind}s/${e.target_id}` : null;
	return (
		<div>
			{href ? (
				<Link href={href} className={cn("font-medium hover:text-primary hover:underline")}>
					{e.target_name}
				</Link>
			) : (
				<span className="font-medium">{e.target_name}</span>
			)}
			<div className="text-xs text-muted-foreground">{kind}</div>
		</div>
	);
}
