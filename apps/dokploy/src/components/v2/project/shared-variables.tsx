import type { ReactNode } from "react";
import { EnvironmentVariables } from "~/components/dashboard/project/environment-variables";
import { ProjectEnvironment } from "~/components/dashboard/projects/project-environment";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

interface Props {
	projectId: string;
	environmentId: string;
}

const variableNames = (env?: string | null) =>
	(env ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.includes("=") && !line.startsWith("#"))
		.map((line) => line.slice(0, line.indexOf("=")));

interface SectionProps {
	kicker: string;
	title: string;
	description: string;
	syntax: string;
	env?: string | null;
	editor: ReactNode;
}

const Section = ({
	kicker,
	title,
	description,
	syntax,
	env,
	editor,
}: SectionProps) => {
	const names = variableNames(env);
	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-wrap items-end gap-x-3.5 gap-y-2">
				<div className="flex flex-[1_1_260px] flex-col gap-1">
					<span className="v2-label">{kicker}</span>
					<h2 className="text-lg font-semibold">{title}</h2>
					<span className="text-[13px] text-v2-muted">
						{description}{" "}
						<code className="font-mono-v2 text-v2-text-2">{syntax}</code>
					</span>
				</div>
				{editor}
			</div>
			<div className="border border-v2-line">
				{names.length === 0 ? (
					<p className="p-4 text-[13px] text-v2-faint">No variables yet.</p>
				) : (
					names.map((name) => (
						<div
							key={name}
							className="flex items-center gap-3 border-b border-v2-line px-4 py-2.5 font-mono-v2 text-xs last:border-b-0"
						>
							<span className="truncate">{name}</span>
							<span className="ml-auto text-v2-faint">••••••••</span>
						</div>
					))
				)}
			</div>
		</section>
	);
};

export const SharedVariables = ({ projectId, environmentId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environment } = api.environment.one.useQuery({
		environmentId,
	});

	return (
		<div className="v2-fade-up mx-auto flex w-full max-w-[980px] flex-col gap-9 px-6 py-8 max-md:px-4">
			<div className="flex flex-col gap-2">
				<span className="v2-label">{project?.name}</span>
				<h1 className="text-[28px] font-medium tracking-[-0.03em]">
					Shared variables
				</h1>
				<p className="max-w-2xl text-sm leading-relaxed text-v2-muted">
					Project variables are shared by every environment. Environment
					variables belong to the environment picked at the top.
				</p>
			</div>
			{permissions?.projectEnvVars.read && (
				<Section
					kicker="Project · all environments"
					title="Project variables"
					description="Reference with"
					syntax="${{project.NAME}}"
					env={project?.env}
					editor={
						<ProjectEnvironment projectId={projectId}>
							<Button variant="outline">Edit as .env</Button>
						</ProjectEnvironment>
					}
				/>
			)}
			{permissions?.environmentEnvVars.read && (
				<Section
					kicker="Environment"
					title={environment?.name ?? "Environment"}
					description="Only for this environment. Reference with"
					syntax="${{environment.NAME}}"
					env={environment?.env}
					editor={
						<EnvironmentVariables environmentId={environmentId}>
							<Button variant="outline">Edit as .env</Button>
						</EnvironmentVariables>
					}
				/>
			)}
		</div>
	);
};
