import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { ProjectActions } from "./project-actions";
import {
	getHealth,
	getProjectServices,
	HEALTH_LABEL,
	type Project,
} from "./project-services";
import { StatusDot } from "./status-dot";

interface Props {
	projects: Project[];
	lastDeploys: Map<string, string>;
}

export const ProjectsTable = ({ projects, lastDeploys }: Props) => (
	<div className="border border-v2-line-2 bg-v2-surface">
		<Table className="min-w-[760px]">
			<TableHeader>
				<TableRow className="v2-label border-v2-line hover:bg-transparent">
					<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
						Project
					</TableHead>
					<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
						Services
					</TableHead>
					<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
						Environments
					</TableHead>
					<TableHead className="h-auto px-[18px] py-3 font-normal text-v2-muted">
						Status
					</TableHead>
					<TableHead className="h-auto px-[18px] py-3 text-right font-normal text-v2-muted">
						Last deploy
					</TableHead>
					<TableHead className="w-12" />
				</TableRow>
			</TableHeader>
			<TableBody>
				{projects.map((project) => {
					const services = getProjectServices(project);
					const health = getHealth(services);
					const lastDeploy = lastDeploys.get(project.projectId);
					return (
						<TableRow
							key={project.projectId}
							className="border-v2-hover hover:bg-[#0d0d0d]"
						>
							<TableCell className="px-[18px] py-3.5 whitespace-normal">
								<Link
									to="/v2/project/$projectId"
									params={{ projectId: project.projectId }}
									className="font-semibold"
								>
									{project.name}
								</Link>
								{project.description && (
									<div className="mt-0.5 text-xs text-v2-muted">
										{project.description}
									</div>
								)}
							</TableCell>
							<TableCell className="px-[18px] py-3.5 text-v2-text-2">
								{services.length}
							</TableCell>
							<TableCell className="px-[18px] py-3.5 text-xs text-v2-muted">
								{project.environments.map((env) => env.name).join(", ")}
							</TableCell>
							<TableCell className="px-[18px] py-3.5">
								<span className="inline-flex items-center gap-1.5 text-[13px]">
									<StatusDot status={health} className="size-2" />
									{HEALTH_LABEL[health]}
								</span>
							</TableCell>
							<TableCell className="px-[18px] py-3.5 text-right text-xs text-v2-muted">
								{lastDeploy
									? formatDistanceToNow(new Date(lastDeploy), {
											addSuffix: true,
										})
									: "Never"}
							</TableCell>
							<TableCell className="py-3.5 pr-3 pl-0 text-right">
								<ProjectActions
									project={project}
									hasServices={services.length > 0}
								/>
							</TableCell>
						</TableRow>
					);
				})}
			</TableBody>
		</Table>
	</div>
);
