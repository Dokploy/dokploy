import { type ReactNode, useState } from "react";
import { EnvironmentVariables } from "~/components/dashboard/project/environment-variables";
import { ProjectEnvironment } from "~/components/dashboard/projects/project-environment";
import { Button } from "~/components/ui/button";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { api } from "~/utils/api";

interface Props {
	projectId: string;
	environmentId: string;
}

export const SharedVariables = ({ projectId, environmentId }: Props) => {
	const [reveal, setReveal] = useState(false);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environment } = api.environment.one.useQuery({ environmentId });

	return (
		<div className="v2-fade-up mx-auto flex w-full max-w-[1100px] flex-col gap-8 px-4 py-10 sm:px-6">
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex flex-[1_1_320px] flex-col gap-2">
					<span className="v2-label">{project?.name}</span>
					<h1 className="text-[32px] leading-[1.1] font-medium tracking-[-0.03em]">
						Shared variables
					</h1>
					<p className="max-w-2xl text-sm leading-relaxed text-v2-muted">
						Project variables are shared by every environment of {project?.name}
						. Environment variables belong to the environment picked at the top.
					</p>
				</div>
				<Button variant="outline" size="sm" onClick={() => setReveal(!reveal)}>
					{reveal ? "Hide values" : "Reveal values"}
				</Button>
			</div>
			{permissions?.projectEnvVars.read && (
				<VariablesSection
					kicker="Project · all environments"
					title="Project variables"
					syntax="${{project.NAME}}"
					env={project?.env}
					reveal={reveal}
					edit={
						<ProjectEnvironment projectId={projectId}>
							<Button size="sm">Edit as .env</Button>
						</ProjectEnvironment>
					}
				/>
			)}
			{permissions?.environmentEnvVars.read && (
				<VariablesSection
					kicker="Environment"
					title={environment?.name ?? ""}
					syntax="${{environment.NAME}}"
					env={environment?.env}
					reveal={reveal}
					edit={
						<EnvironmentVariables environmentId={environmentId}>
							<Button size="sm">Edit as .env</Button>
						</EnvironmentVariables>
					}
				/>
			)}
		</div>
	);
};

interface SectionProps {
	kicker: string;
	title: string;
	syntax: string;
	env?: string | null;
	reveal: boolean;
	edit: ReactNode;
}

const VariablesSection = ({
	kicker,
	title,
	syntax,
	env,
	reveal,
	edit,
}: SectionProps) => {
	const rows = (env ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.includes("=") && !line.startsWith("#"));

	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-wrap items-end gap-3">
				<div className="flex flex-1 flex-col gap-1">
					<span className="v2-label">{kicker}</span>
					<h2 className="text-lg font-semibold">{title}</h2>
					<span className="text-[13px] text-v2-muted">
						Reference with <span className="font-mono-v2">{syntax}</span>
					</span>
				</div>
				{edit}
			</div>
			<div className="border border-v2-border overflow-hidden rounded-lg">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead className="v2-label w-[40%]">Name</TableHead>
							<TableHead className="v2-label">Value</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{rows.length === 0 && (
							<TableRow>
								<TableCell
									colSpan={2}
									className="py-6 text-center text-v2-muted"
								>
									No variables yet
								</TableCell>
							</TableRow>
						)}
						{rows.map((line) => {
							const index = line.indexOf("=");
							return (
								<TableRow key={line}>
									<TableCell className="font-mono-v2 text-[13px]">
										{line.slice(0, index)}
									</TableCell>
									<TableCell className="max-w-0 truncate font-mono-v2 text-[13px] text-v2-text-2">
										{reveal ? line.slice(index + 1) : "••••••••••••"}
									</TableCell>
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			</div>
		</section>
	);
};
