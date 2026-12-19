import { format, formatDistanceToNowStrict } from "date-fns";
import { ChevronLeft, ChevronRight, LogOut, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { TabIndicator } from "~/components/ui/tab-indicator";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

type Session = RouterOutputs["user"]["listSessions"][number];
type Status = "active" | "expired";

const PAGE_SIZE = 15;

export function SessionsSection() {
	const utils = api.useUtils();
	const { data: auth } = api.user.get.useQuery();
	const isOwner = auth?.role === "owner";
	const { data: sessions, isPending } = api.user.listSessions.useQuery();
	const { data: members } = api.user.all.useQuery(undefined, {
		enabled: isOwner,
	});
	const revoke = api.user.revokeSession.useMutation();

	const [status, setStatus] = useState<Status>("active");
	const [userId, setUserId] = useState("all");
	const [query, setQuery] = useState("");
	const [page, setPage] = useState(0);

	const all = sessions ?? [];
	const counts = {
		active: all.filter((s) => !isExpired(s)).length,
		expired: all.filter(isExpired).length,
	};
	const myOtherSessions = all.filter(
		(s) => s.userId === auth?.user.id && !s.isCurrent && !isExpired(s),
	);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (sessions ?? [])
			.filter((s) => (status === "expired") === isExpired(s))
			.filter((s) => !isOwner || userId === "all" || s.userId === userId)
			.filter(
				(s) =>
					!q ||
					[s.ipAddress, describeAgent(s.userAgent), s.email]
						.filter(Boolean)
						.some((field) => field?.toLowerCase().includes(q)),
			)
			.sort(
				(a, b) =>
					Number(b.isCurrent) - Number(a.isCurrent) ||
					new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
			);
	}, [sessions, status, userId, query, isOwner]);

	const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
	const safePage = Math.min(page, pageCount - 1);
	const rows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

	const signOutOthers = async () => {
		try {
			await Promise.all(
				myOtherSessions.map((s) => revoke.mutateAsync({ sessionId: s.id })),
			);
			await utils.user.listSessions.invalidate();
			toast.success(
				`Signed out of ${myOtherSessions.length} other session${myOtherSessions.length === 1 ? "" : "s"}`,
			);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Failed to revoke sessions",
			);
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<label className="app-field flex h-8 w-[220px] items-center gap-2 border px-2.5 text-sm">
					<Search className="size-3.5 flex-none text-muted-foreground" />
					<span className="sr-only">Search sessions</span>
					<input
						type="search"
						value={query}
						onChange={(e) => {
							setQuery(e.target.value);
							setPage(0);
						}}
						placeholder="Search IP, browser, email"
						autoComplete="off"
						className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<div className="relative isolate inline-flex gap-0.5 rounded-lg border border-border p-0.5">
					{(["active", "expired"] as const).map((id) => (
						<button
							key={id}
							type="button"
							aria-pressed={status === id}
							onClick={() => {
								setStatus(id);
								setPage(0);
							}}
							className={cn(
								"flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs capitalize transition-colors",
								status === id
									? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
									: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
							)}
						>
							{id}
							<span className="tabular-nums text-muted-foreground/70">
								{counts[id]}
							</span>
						</button>
					))}
					<TabIndicator variant="segment" />
				</div>
				{isOwner && (
					<Select
						value={userId}
						onValueChange={(value) => {
							setUserId(value);
							setPage(0);
						}}
					>
						<SelectTrigger size="sm" className="w-[160px]">
							<SelectValue placeholder="User" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">All users</SelectItem>
							{members?.map((m) => (
								<SelectItem key={m.user.id} value={m.user.id}>
									{fullName(m.user) || m.user.email}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}
				{myOtherSessions.length > 0 && (
					<DialogAction
						title="Sign out other sessions"
						description={`This signs you out on ${myOtherSessions.length} other device${myOtherSessions.length === 1 ? "" : "s"}. This device stays signed in.`}
						type="destructive"
						onClick={signOutOthers}
					>
						<Button
							variant="outline"
							size="xs"
							className="ml-auto"
							isLoading={revoke.isPending}
						>
							<LogOut className="size-3.5" />
							Sign out others
						</Button>
					</DialogAction>
				)}
			</div>

			{isPending ? (
				<ListLoader rows={5} />
			) : rows.length === 0 ? (
				<p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
					{query || userId !== "all"
						? "No sessions match your filters."
						: `No ${status} sessions.`}
				</p>
			) : (
				<RowList>
					{rows.map((session) => (
						<SessionRow key={session.id} session={session} showUser={isOwner} />
					))}
					{pageCount > 1 && (
						<div className="flex items-center gap-4 px-4 py-2.5 text-xs text-muted-foreground">
							<span className="tabular-nums">
								{safePage * PAGE_SIZE + 1}–
								{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of{" "}
								{filtered.length}
							</span>
							<span className="flex-1" />
							<Button
								variant="ghost"
								size="xs"
								disabled={safePage === 0}
								onClick={() => setPage(safePage - 1)}
							>
								<ChevronLeft />
								Previous
							</Button>
							<Button
								variant="ghost"
								size="xs"
								disabled={safePage >= pageCount - 1}
								onClick={() => setPage(safePage + 1)}
							>
								Next
								<ChevronRight />
							</Button>
						</div>
					)}
				</RowList>
			)}
		</div>
	);
}

function SessionRow({
	session,
	showUser,
}: {
	session: Session;
	showUser: boolean;
}) {
	const utils = api.useUtils();
	const { mutateAsync, isPending } = api.user.revokeSession.useMutation();
	const expired = isExpired(session);
	const device = describeAgent(session.userAgent);
	const name = fullName(session) || session.email;
	const createdAt = new Date(session.createdAt);
	const expiresAt = new Date(session.expiresAt);

	return (
		<Row
			dimmed={expired}
			title={
				<>
					<span className="truncate">{device}</span>
					{session.isCurrent && (
						<StatusPill tone="success">This device</StatusPill>
					)}
				</>
			}
			meta={
				<span className="flex min-w-0 items-center gap-1.5">
					<span className="font-mono">{session.ipAddress || "Unknown IP"}</span>
					{showUser && (
						<>
							<span className="text-muted-foreground/70">·</span>
							<span className="truncate" title={session.email}>
								{name}
							</span>
						</>
					)}
					<span className="text-muted-foreground/70">·</span>
					<span title={format(createdAt, "PPpp")}>
						signed in{" "}
						{formatDistanceToNowStrict(createdAt, { addSuffix: true })}
					</span>
					<span className="text-muted-foreground/70 max-sm:hidden">·</span>
					<span className="max-sm:hidden" title={format(expiresAt, "PPpp")}>
						{expired ? "expired" : "expires"}{" "}
						{formatDistanceToNowStrict(expiresAt, { addSuffix: true })}
					</span>
				</span>
			}
			actions={
				!session.isCurrent &&
				!expired && (
					<DialogAction
						title="Revoke session"
						description={`Sign out ${device} (${session.ipAddress || "unknown IP"}) for ${name}?`}
						type="destructive"
						onClick={async () => {
							try {
								await mutateAsync({ sessionId: session.id });
								await utils.user.listSessions.invalidate();
								toast.success("Session revoked");
							} catch (error) {
								toast.error(
									error instanceof Error
										? error.message
										: "Failed to revoke session",
								);
							}
						}}
					>
						<Button
							variant="ghost"
							size="xs"
							className="text-muted-foreground hover:text-destructive"
							isLoading={isPending}
						>
							Revoke
						</Button>
					</DialogAction>
				)
			}
		/>
	);
}

const isExpired = (s: Session) => new Date(s.expiresAt) <= new Date();

const fullName = (u: { firstName: string | null; lastName: string | null }) =>
	`${u.firstName ?? ""} ${u.lastName ?? ""}`.trim();

function describeAgent(ua: string | null) {
	if (!ua) return "Unknown";
	if (/curl\/|wget\/|node|axios|python|go-http/i.test(ua)) return "CLI";
	const browser = ua.includes("Edg/")
		? "Edge"
		: ua.includes("Firefox/")
			? "Firefox"
			: ua.includes("Chrome/")
				? "Chrome"
				: ua.includes("Safari/")
					? "Safari"
					: null;
	const os = /iPhone|iPad/.test(ua)
		? "iOS"
		: ua.includes("Android")
			? "Android"
			: ua.includes("Mac OS X")
				? "macOS"
				: ua.includes("Windows")
					? "Windows"
					: ua.includes("Linux")
						? "Linux"
						: null;
	if (!browser) return ua.slice(0, 40);
	return os ? `${browser} on ${os}` : browser;
}
