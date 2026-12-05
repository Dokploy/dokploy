import { Link } from "@tanstack/react-router";
import { formatDistanceToNow, intervalToDuration } from "date-fns";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { type Deployment, getDeploymentService } from "./project-services";
import { StatusDot } from "./status-dot";

const STATUS_LABEL: Record<string, string> = {
	running: "Building",
	done: "Done",
	error: "Failed",
	cancelled: "Cancelled",
};

const formatDuration = ({ startedAt, finishedAt }: Deployment) => {
	if (!startedAt || !finishedAt) return "—";
	const {
		hours = 0,
		minutes = 0,
		seconds = 0,
	} = intervalToDuration({
		start: new Date(startedAt),
		end: new Date(finishedAt),
	});
	const totalMinutes = hours * 60 + minutes;
	return totalMinutes > 0
		? `${totalMinutes}m ${String(seconds).padStart(2, "0")}s`
		: `${seconds}s`;
};

interface Props {
	deployments: Deployment[];
}

export const RecentDeployments = ({ deployments }: Props) => (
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
			<Link to="/dashboard/deployments" className="v2-label hover:text-v2-text">
				View all →
			</Link>
		</div>
		<div className="border border-v2-line-2 bg-v2-surface">
			{deployments.length === 0 ? (
				<p className="p-12 text-center text-sm text-v2-muted">
					No deployments yet.
				</p>
			) : (
				<Table className="min-w-[760px]">
					<TableHeader>
						<TableRow className="v2-label border-v2-line hover:bg-transparent">
							<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
								Service
							</TableHead>
							<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
								Deployment
							</TableHead>
							<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
								Status
							</TableHead>
							<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
								Duration
							</TableHead>
							<TableHead className="h-auto px-[18px] py-3 text-right font-normal text-v2-muted">
								When
							</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{deployments.map((deployment) => {
							const service = getDeploymentService(deployment);
							return (
								<TableRow
									key={deployment.deploymentId}
									className="border-v2-hover hover:bg-[#0d0d0d]"
								>
									<TableCell className="px-[18px] py-[13px]">
										{service ? (
											<>
												<Link
													to="/v2/project/$projectId"
													params={{ projectId: service.projectId }}
													className="font-semibold"
												>
													{service.name}
												</Link>
												<span className="text-v2-faint">
													{" "}
													· {service.projectName}
												</span>
											</>
										) : (
											<span className="text-v2-faint">—</span>
										)}
									</TableCell>
									<TableCell className="max-w-[360px] truncate px-[18px] py-[13px] text-v2-text-2">
										{deployment.title}
									</TableCell>
									<TableCell className="px-[18px] py-[13px]">
										<span className="inline-flex items-center gap-1.5 text-[13px]">
											<StatusDot status={deployment.status} />
											{STATUS_LABEL[deployment.status ?? "running"]}
										</span>
									</TableCell>
									<TableCell className="px-[18px] py-[13px] text-xs text-v2-muted">
										{formatDuration(deployment)}
									</TableCell>
									<TableCell className="px-[18px] py-[13px] text-right text-xs text-v2-muted">
										{formatDistanceToNow(new Date(deployment.createdAt), {
											addSuffix: true,
										})}
									</TableCell>
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			)}
		</div>
	</section>
);
