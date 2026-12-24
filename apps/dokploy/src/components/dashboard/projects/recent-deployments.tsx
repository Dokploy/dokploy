import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight } from "lucide-react";
import { Button } from "~/components/ui/button";
import { getShortCommitHash } from "~/lib/commit-hash";
import { api, type RouterOutputs } from "~/utils/api";
import { StatusDot } from "./status-dot";

const LIMIT = 5;

const DEPLOYMENT_LABEL: Record<string, string> = {
	running: "Building",
	done: "Done",
	error: "Failed",
	cancelled: "Cancelled",
};

const TH = "app-label border-b border-border px-[18px] py-3 font-normal";
const TD = "border-b border-accent px-[18px] py-[13px]";

export const formatDuration = (start: string | null, end: string | null) => {
	if (!start) return "—";
	const seconds = Math.max(
		0,
		Math.round(
			((end ? new Date(end) : new Date()).getTime() -
				new Date(start).getTime()) /
				1000,
		),
	);
	const minutes = Math.floor(seconds / 60);
	return minutes > 0
		? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
		: `${seconds}s`;
};

type Deployment = RouterOutputs["deployment"]["allCentralized"][number];

export const DeploymentsTable = ({
	deployments,
	empty = "No deployments yet.",
}: {
	deployments: Deployment[];
	empty?: string;
}) => (
	<div className="relative overflow-x-auto border border-border bg-card rounded-lg">
		<table className="w-full min-w-[760px] border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Service</th>
					<th className={TH}>Deployment</th>
					<th className={TH}>Status</th>
					<th className={TH}>Duration</th>
					<th className={`${TH} text-right`}>When</th>
				</tr>
			</thead>
			<tbody>
				{deployments.length === 0 && (
					<tr>
						<td
							colSpan={5}
							className="px-[18px] py-8 text-center text-muted-foreground"
						>
							{empty}
						</td>
					</tr>
				)}
				{deployments.map((deployment) => {
					const service = deployment.application ?? deployment.compose;
					const serviceId =
						deployment.application?.applicationId ??
						deployment.compose?.composeId;
					const project = service?.environment.project;
					const commitHash = getShortCommitHash(deployment.description);
					return (
						<tr
							key={deployment.deploymentId}
							title={deployment.title}
							className="relative transition-colors hover:bg-muted"
						>
							<td className={`${TD} whitespace-nowrap`}>
								{project ? (
									<Link
										to="/project/$projectId"
										params={{ projectId: project.projectId }}
										search={{
											environmentId: service?.environment.environmentId,
											service: serviceId,
											tab: "deployments",
											deployment: deployment.deploymentId,
										}}
										className="font-semibold after:absolute after:inset-0"
									>
										{service?.name}
									</Link>
								) : (
									<span className="font-semibold">{service?.name}</span>
								)}
								{project && (
									<span className="text-muted-foreground/70">
										{" "}
										· {project.name}
									</span>
								)}
							</td>
							<td className={`${TD} max-w-[420px] text-foreground/85`}>
								<div className="flex items-baseline gap-2">
									<span className="truncate">{deployment.title}</span>
									{commitHash && (
										<span className="shrink-0 font-mono text-xs text-muted-foreground">
											{commitHash}
										</span>
									)}
								</div>
							</td>
							<td className={TD}>
								<span className="inline-flex items-center gap-1.5 text-[13px]">
									<StatusDot status={deployment.status} />
									{DEPLOYMENT_LABEL[deployment.status ?? "running"]}
								</span>
							</td>
							<td className={`${TD} font-sans text-xs text-muted-foreground`}>
								{formatDuration(deployment.startedAt, deployment.finishedAt)}
							</td>
							<td
								className={`${TD} text-right font-sans text-xs text-muted-foreground`}
							>
								{formatDistanceToNow(new Date(deployment.createdAt), {
									addSuffix: true,
								})}
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	</div>
);

export const RecentDeployments = () => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: deployments } = api.deployment.allCentralized.useQuery(
		undefined,
		{ enabled: !!permissions?.deployment.read, refetchInterval: 10000 },
	);

	if (!permissions?.deployment.read) return null;

	return (
		<section
			aria-labelledby="recent-deployments"
			className="flex flex-col gap-3.5"
		>
			<div className="flex items-center gap-3">
				<h2
					id="recent-deployments"
					className="text-lg font-medium tracking-[-0.02em]"
				>
					Recent deployments
				</h2>
				<span className="flex-1" />
				<Button size="sm" asChild>
					<Link to="/services" search={{ view: "deployments" }}>
						View all
						<ArrowRight className="size-3.5" />
					</Link>
				</Button>
			</div>
			<DeploymentsTable deployments={deployments?.slice(0, LIMIT) ?? []} />
		</section>
	);
};
