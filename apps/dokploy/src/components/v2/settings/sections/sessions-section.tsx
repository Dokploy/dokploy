import { format, formatDistanceToNowStrict } from "date-fns";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

type Session = RouterOutputs["user"]["listSessions"][number];
type Status = "active" | "expired";

const PAGE_SIZE = 15;

const CHIP =
	"inline-flex h-9 items-center gap-2 border px-3 font-mono-v2 text-[11px] tracking-[0.08em] uppercase transition-colors rounded-md";
const CHIP_OFF =
	"border-v2-border text-v2-muted hover:border-v2-sep hover:text-v2-text";
const CHIP_ON = "border-v2-text bg-v2-text text-v2-bg";

const TH = "v2-label border-b border-v2-line px-[18px] py-3 font-normal";
const TD = "border-b border-v2-hover px-[18px] py-3";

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
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<label className="v2-field flex h-9 w-[220px] items-center gap-2.5 border px-3">
					<Search className="size-4 flex-none text-v2-muted" />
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
						className="min-w-0 flex-1 bg-transparent text-v2-text outline-none placeholder:text-v2-faint [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<div className="flex gap-1.5">
					{(["active", "expired"] as const).map((id) => (
						<button
							key={id}
							type="button"
							aria-pressed={status === id}
							onClick={() => {
								setStatus(id);
								setPage(0);
							}}
							className={cn(CHIP, status === id ? CHIP_ON : CHIP_OFF)}
						>
							{id}
							<span className="opacity-60">{counts[id]}</span>
						</button>
					))}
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
							size="sm"
							className="ml-auto"
							isLoading={revoke.isPending}
						>
							Sign out other sessions
						</Button>
					</DialogAction>
				)}
			</div>

			<div className="overflow-x-auto rounded-lg border border-v2-line-2">
				<table className="w-full min-w-[640px] border-collapse text-sm">
					<thead>
						<tr className="text-left">
							<th className={TH}>Device</th>
							{isOwner && <th className={TH}>User</th>}
							<th className={TH}>Signed in</th>
							<th className={TH}>
								{status === "active" ? "Expires" : "Expired"}
							</th>
							<th className={TH}>
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.length === 0 && (
							<tr>
								<td
									colSpan={isOwner ? 5 : 4}
									className="px-[18px] py-10 text-center text-v2-muted"
								>
									{isPending
										? "Loading sessions…"
										: query || userId !== "all"
											? "No sessions match your filters."
											: `No ${status} sessions.`}
								</td>
							</tr>
						)}
						{rows.map((session) => (
							<SessionRow
								key={session.id}
								session={session}
								showUser={isOwner}
							/>
						))}
					</tbody>
				</table>
				{pageCount > 1 && (
					<div className="flex items-center gap-4 px-[18px] py-3">
						<span className="v2-label">
							{safePage * PAGE_SIZE + 1}–
							{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of{" "}
							{filtered.length}
						</span>
						<span className="flex-1" />
						<button
							type="button"
							disabled={safePage === 0}
							onClick={() => setPage(safePage - 1)}
							className="v2-label hover:text-v2-text disabled:pointer-events-none disabled:opacity-40"
						>
							← Prev
						</button>
						<button
							type="button"
							disabled={safePage >= pageCount - 1}
							onClick={() => setPage(safePage + 1)}
							className="v2-label hover:text-v2-text disabled:pointer-events-none disabled:opacity-40"
						>
							Next →
						</button>
					</div>
				)}
			</div>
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
		<tr className="transition-colors hover:bg-v2-row">
			<td className={TD}>
				<div className="flex flex-col gap-0.5">
					<span className="flex items-center gap-2">
						<span className={cn("font-semibold", expired && "text-v2-muted")}>
							{device}
						</span>
						{session.isCurrent && (
							<span className="inline-flex items-center gap-1.5 text-[12px] text-v2-ok">
								<span className="size-1.5 rounded-full bg-v2-ok" />
								This device
							</span>
						)}
					</span>
					<span className="font-mono-v2 text-xs text-v2-faint">
						{session.ipAddress || "Unknown IP"}
					</span>
				</div>
			</td>
			{showUser && (
				<td className={`${TD} max-w-[220px]`}>
					<div className="flex flex-col gap-0.5">
						<span className="truncate text-v2-text-2">{name}</span>
						{fullName(session) && (
							<span className="truncate text-xs text-v2-faint">
								{session.email}
							</span>
						)}
					</div>
				</td>
			)}
			<td
				className={`${TD} text-[13px] text-v2-muted`}
				title={format(createdAt, "PPpp")}
			>
				{formatDistanceToNowStrict(createdAt, { addSuffix: true })}
			</td>
			<td
				className={`${TD} text-[13px] text-v2-muted`}
				title={format(expiresAt, "PPpp")}
			>
				{formatDistanceToNowStrict(expiresAt, { addSuffix: true })}
			</td>
			<td className={`${TD} text-right`}>
				{!session.isCurrent && !expired && (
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
						<button
							type="button"
							disabled={isPending}
							className="text-[13px] text-v2-muted transition-colors hover:text-v2-err disabled:opacity-40"
						>
							Revoke
						</button>
					</DialogAction>
				)}
			</td>
		</tr>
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
