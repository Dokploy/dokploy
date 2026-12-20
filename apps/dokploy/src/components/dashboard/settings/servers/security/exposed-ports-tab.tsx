import {
	LIST_ROW,
	LIST_TD,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { api } from "~/utils/api";
import {
	EmptyRow,
	ErrorState,
	LoadingState,
	Section,
	SectionHeader,
} from "./section-header";

const RISK = {
	critical: { tone: "error", label: "Critical" },
	high: { tone: "error", label: "High" },
	medium: { tone: "warning", label: "Review" },
	info: { tone: "muted", label: "Expected" },
} as const;

interface Props {
	serverId: string;
}

export const ExposedPortsTab = ({ serverId }: Props) => {
	const { data, isPending, isError, error, refetch, isRefetching } =
		api.serverSecurity.exposedPorts.useQuery({ serverId }, { retry: false });

	if (isPending) return <LoadingState />;
	if (isError)
		return (
			<ErrorState
				message={error.message}
				onRetry={() => refetch()}
				isRetrying={isRefetching}
			/>
		);

	const ports = data?.ports ?? [];
	const ufw = data?.ufw;
	const risky = ports.filter(
		(port) => port.risk === "critical" || port.risk === "high",
	);
	const hasDockerPorts = ports.some((port) => port.dockerName);

	return (
		<div className="flex flex-col gap-4">
			<SectionHeader
				description="Ports listening on a public interface of this server."
				onRefresh={() => refetch()}
				isRefreshing={isRefetching}
			/>

			<div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-border p-4">
				<div className="flex flex-col gap-1">
					<span className="text-xs text-muted-foreground">Firewall (UFW)</span>
					{!ufw?.installed ? (
						<StatusPill>Not installed</StatusPill>
					) : (
						<StatusPill tone={ufw.active ? "success" : "error"}>
							{ufw.active ? "Active" : "Inactive"}
						</StatusPill>
					)}
				</div>
				{ufw?.active && ufw.defaultIncoming && (
					<div className="flex flex-col gap-1">
						<span className="text-xs text-muted-foreground">
							Default incoming
						</span>
						<span className="text-sm font-medium">{ufw.defaultIncoming}</span>
					</div>
				)}
				<div className="flex flex-col gap-1">
					<span className="text-xs text-muted-foreground">Public ports</span>
					<span className="text-sm font-medium tabular-nums">
						{ports.length}
					</span>
				</div>
			</div>

			{risky.length > 0 && (
				<p className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-muted-foreground">
					<span className="font-medium text-destructive">
						{risky.length} sensitive{" "}
						{risky.length === 1 ? "port is" : "ports are"} public.
					</span>{" "}
					Stop publishing them or restrict access with your provider's firewall.
				</p>
			)}

			<Section title="Listening ports">
				<ListTable
					columns={["Port", "Service", "Process", "Listening on", "Risk"]}
				>
					{ports.length === 0 ? (
						<EmptyRow colSpan={5}>No public ports found</EmptyRow>
					) : (
						ports.map((port) => {
							const risk = RISK[port.risk];
							return (
								<tr key={`${port.protocol}/${port.port}`} className={LIST_ROW}>
									<td className={`${LIST_TD} font-mono text-xs`}>
										{port.port}/{port.protocol}
									</td>
									<td className={LIST_TD}>{port.label ?? "Unknown"}</td>
									<td className={LIST_TD}>
										<div className="flex flex-col">
											<span>{port.dockerName ?? port.process ?? "-"}</span>
											{port.dockerName && (
												<span className="text-xs text-muted-foreground">
													Docker
												</span>
											)}
										</div>
									</td>
									<td
										className={`${LIST_TD} font-mono text-xs text-muted-foreground`}
									>
										{port.addresses.join(", ")}
									</td>
									<td className={LIST_TD}>
										<StatusPill tone={risk.tone}>{risk.label}</StatusPill>
									</td>
								</tr>
							);
						})
					)}
				</ListTable>
				{hasDockerPorts && (
					<p className="text-xs text-muted-foreground">
						Ports published by Docker bypass UFW, so blocking them there doesn't
						make them private.
					</p>
				)}
			</Section>
		</div>
	);
};
