import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import {
	LIST_ROW,
	LIST_TD,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import {
	EmptyRow,
	ErrorState,
	LoadingState,
	SearchInput,
	Section,
	SectionHeader,
} from "./section-header";
import { SessionActions } from "./session-actions";

interface Props {
	serverId: string;
	canEdit: boolean;
}

const Stat = ({ label, value }: { label: string; value: number }) => (
	<div className="flex flex-col gap-1">
		<span className="text-xs text-muted-foreground">{label}</span>
		<span className="text-lg font-medium tabular-nums">
			{value.toLocaleString()}
		</span>
	</div>
);

const FAILED_LOGINS_PAGE_SIZE = 10;

export const ActivityTab = ({ serverId, canEdit }: Props) => {
	const { data, isPending, isError, error, refetch, isRefetching } =
		api.serverSecurity.activity.useQuery({ serverId }, { retry: false });
	const [failedSearch, setFailedSearch] = useState("");
	const [failedPage, setFailedPage] = useState(0);

	if (isPending) return <LoadingState />;
	if (isError)
		return (
			<ErrorState
				message={error.message}
				onRetry={() => refetch()}
				isRetrying={isRefetching}
			/>
		);

	const sessions = data.activeSessions ?? [];
	const recentLogins = data.recentLogins ?? [];
	const failedLogins = data.failedLogins ?? [];
	const failedWindow =
		data.failedLoginsWindow === "logFile" ? "recent log" : "24h";
	const filteredFailedLogins = failedSearch.trim()
		? failedLogins.filter((source) => source.ip.includes(failedSearch.trim()))
		: failedLogins;
	const failedPageCount = Math.max(
		1,
		Math.ceil(filteredFailedLogins.length / FAILED_LOGINS_PAGE_SIZE),
	);
	const currentFailedPage = Math.min(failedPage, failedPageCount - 1);
	const pagedFailedLogins = filteredFailedLogins.slice(
		currentFailedPage * FAILED_LOGINS_PAGE_SIZE,
		(currentFailedPage + 1) * FAILED_LOGINS_PAGE_SIZE,
	);

	return (
		<div className="flex flex-col gap-4">
			<SectionHeader
				description="Who is connected and recent SSH login attempts."
				onRefresh={() => refetch()}
				isRefreshing={isRefetching}
			/>

			<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-border p-4 md:grid-cols-3">
				<Stat label="Active sessions" value={sessions.length} />
				<Stat
					label={`Failed logins (${failedWindow})`}
					value={data.failedLoginsTotal ?? 0}
				/>
				<Stat
					label={`Attacking IPs (${failedWindow})`}
					value={data.failedLoginsUniqueIps ?? 0}
				/>
			</div>

			<Section title={`Active sessions (${sessions.length})`}>
				<ListTable columns={["User", "Terminal", "From", "Since", ""]}>
					{sessions.length === 0 ? (
						<EmptyRow colSpan={5}>No active sessions</EmptyRow>
					) : (
						sessions.map((session) => {
							const isPanelSession =
								!!session.from && (data.panelIps ?? []).includes(session.from);
							return (
								<tr
									key={`${session.user}-${session.terminal}`}
									className={LIST_ROW}
								>
									<td className={`${LIST_TD} font-medium`}>{session.user}</td>
									<td className={`${LIST_TD} font-mono text-xs`}>
										{session.terminal}
									</td>
									<td className={LIST_TD}>
										<div className="flex items-center gap-2">
											<span className="font-mono text-xs">
												{session.from ?? "local"}
											</span>
											{isPanelSession && <StatusPill>Dokploy</StatusPill>}
										</div>
									</td>
									<td
										className={`${LIST_TD} text-xs tabular-nums text-muted-foreground`}
									>
										{session.since}
									</td>
									<td className={LIST_TD}>
										<SessionActions
											serverId={serverId}
											terminal={session.terminal}
											user={session.user}
											from={session.from}
											isPanelSession={isPanelSession}
											canEdit={canEdit}
											onDisconnected={refetch}
										/>
									</td>
								</tr>
							);
						})
					)}
				</ListTable>
			</Section>

			<div className="grid gap-4 lg:grid-cols-2">
				<Section title="Recent logins">
					<ListTable columns={["User", "From", "When"]}>
						{recentLogins.length === 0 ? (
							<EmptyRow colSpan={3}>No login history available</EmptyRow>
						) : (
							recentLogins.map((login, index) => (
								<tr
									key={`${login.user}-${login.when}-${index}`}
									className={LIST_ROW}
								>
									<td className={`${LIST_TD} font-medium`}>{login.user}</td>
									<td className={`${LIST_TD} font-mono text-xs`}>
										{login.from}
									</td>
									<td
										className={`${LIST_TD} whitespace-nowrap text-xs tabular-nums text-muted-foreground`}
									>
										{login.when}
									</td>
								</tr>
							))
						)}
					</ListTable>
				</Section>

				<Section
					title={`Failed login sources (${failedWindow})`}
					actions={
						failedLogins.length > 0 && (
							<SearchInput
								value={failedSearch}
								onChange={(value) => {
									setFailedSearch(value);
									setFailedPage(0);
								}}
								placeholder="Search IP"
								className="w-44"
							/>
						)
					}
				>
					<ListTable columns={["IP address", "Attempts"]}>
						{filteredFailedLogins.length === 0 ? (
							<EmptyRow colSpan={2}>
								{failedLogins.length === 0 ? "No failed logins" : "No matches"}
							</EmptyRow>
						) : (
							pagedFailedLogins.map((source) => (
								<tr key={source.ip} className={LIST_ROW}>
									<td className={`${LIST_TD} font-mono text-xs`}>
										{source.ip}
									</td>
									<td className={`${LIST_TD} tabular-nums`}>
										{source.attempts.toLocaleString()}
									</td>
								</tr>
							))
						)}
					</ListTable>
					{filteredFailedLogins.length > FAILED_LOGINS_PAGE_SIZE && (
						<div className="flex items-center justify-between text-xs text-muted-foreground">
							<span className="tabular-nums">
								{filteredFailedLogins.length.toLocaleString()} IPs · Page{" "}
								{currentFailedPage + 1} of {failedPageCount}
							</span>
							<div className="flex gap-1">
								<Button
									variant="outline"
									size="icon-xs"
									aria-label="Previous page"
									disabled={currentFailedPage === 0}
									onClick={() => setFailedPage(currentFailedPage - 1)}
								>
									<ChevronLeft />
								</Button>
								<Button
									variant="outline"
									size="icon-xs"
									aria-label="Next page"
									disabled={currentFailedPage >= failedPageCount - 1}
									onClick={() => setFailedPage(currentFailedPage + 1)}
								>
									<ChevronRight />
								</Button>
							</div>
						</div>
					)}
				</Section>
			</div>
		</div>
	);
};
