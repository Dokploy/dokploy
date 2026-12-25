import { formatDistanceToNow } from "date-fns";
import { AlertBlock } from "~/components/shared/alert-block";
import { StatusPill } from "~/components/shared/list-states";
import { api } from "~/utils/api";
import {
	ErrorState,
	LoadingState,
	Section,
	SectionHeader,
} from "./section-header";

interface Props {
	serverId: string;
}

const STALE_PACKAGE_LISTS_MS = 7 * 24 * 60 * 60 * 1000;

export const UpdatesTab = ({ serverId }: Props) => {
	const { data, isPending, isError, error, refetch, isRefetching } =
		api.serverSecurity.pendingUpdates.useQuery({ serverId }, { retry: false });

	if (isPending) return <LoadingState />;
	if (isError)
		return (
			<ErrorState
				message={error.message}
				onRetry={() => refetch()}
				isRetrying={isRefetching}
			/>
		);

	const pending = data.pendingSecurityUpdates ?? [];
	const rebootRequiredBy = data.rebootRequiredBy ?? [];
	const listsAreStale =
		!data.listsUpdatedAt ||
		Date.now() - data.listsUpdatedAt > STALE_PACKAGE_LISTS_MS;

	return (
		<div className="flex flex-col gap-4">
			<SectionHeader
				description="Operating system security patches available for this server."
				onRefresh={() => refetch()}
				isRefreshing={isRefetching}
			/>

			{!data.supported ? (
				<AlertBlock type="info">
					Update checks are only supported on Debian and Ubuntu servers.
				</AlertBlock>
			) : !data.checkSucceeded ? (
				<AlertBlock type="error">
					Couldn't read the pending updates from apt. Run{" "}
					<code>apt list --upgradable</code> on the server to see the error.
				</AlertBlock>
			) : (
				<>
					<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-border p-4 md:grid-cols-3">
						<div className="flex flex-col gap-1">
							<span className="text-xs text-muted-foreground">
								Security updates
							</span>
							<span className="text-lg font-medium tabular-nums">
								{pending.length}
							</span>
						</div>
						<div className="flex flex-col gap-1">
							<span className="text-xs text-muted-foreground">
								Reboot required
							</span>
							<span>
								<StatusPill tone={data.rebootRequired ? "warning" : "success"}>
									{data.rebootRequired ? "Yes" : "No"}
								</StatusPill>
							</span>
						</div>
						<div className="flex flex-col gap-1">
							<span className="text-xs text-muted-foreground">
								Package lists refreshed
							</span>
							<span className="text-sm font-medium">
								{data.listsUpdatedAt
									? formatDistanceToNow(data.listsUpdatedAt, {
											addSuffix: true,
										})
									: "Never"}
							</span>
						</div>
					</div>

					{listsAreStale && (
						<AlertBlock type="warning">
							The package lists are out of date, so this list may be missing
							updates. Run <code>apt update</code> on the server to refresh
							them.
						</AlertBlock>
					)}

					{data.rebootRequired && (
						<p className="rounded-md border border-yellow-600/30 bg-yellow-600/5 px-3 py-2 text-xs text-muted-foreground dark:border-yellow-500/30 dark:bg-yellow-500/5">
							<span className="font-medium text-yellow-600 dark:text-yellow-500">
								Reboot required.
							</span>{" "}
							Updates to {rebootRequiredBy.join(", ") || "system packages"} take
							effect after a reboot.
						</p>
					)}

					<Section title={`Pending security updates (${pending.length})`}>
						{pending.length > 0 ? (
							<div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border p-3">
								{pending.map((pkg) => (
									<span
										key={pkg}
										className="inline-flex h-6 items-center rounded-md border border-border px-2 font-mono text-xs text-foreground"
									>
										{pkg}
									</span>
								))}
							</div>
						) : (
							<p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[13px] text-muted-foreground">
								The server is up to date.
							</p>
						)}
					</Section>
				</>
			)}
		</div>
	);
};
