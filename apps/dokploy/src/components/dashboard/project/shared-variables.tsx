import { Eye, EyeOff, Pencil } from "lucide-react";
import { type ReactNode, useState } from "react";
import { EnvironmentVariables } from "~/components/dashboard/project/environment-variables";
import { ProjectEnvironment } from "~/components/dashboard/projects/project-environment";
import { StackedCard } from "~/components/shared/stacked-card";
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
		<div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 px-4 pt-6 pb-16 sm:px-6">
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex flex-[1_1_320px] flex-col gap-1">
					<h1 className="text-xl font-semibold tracking-[-0.01em]">
						Shared variables
					</h1>
					<p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
						Project variables are shared by every environment of {project?.name}
						. Environment variables belong to the environment picked at the top.
					</p>
				</div>
				<Button variant="outline" size="sm" onClick={() => setReveal(!reveal)}>
					{reveal ? <EyeOff /> : <Eye />}
					{reveal ? "Hide values" : "Reveal values"}
				</Button>
			</div>
			{permissions?.projectEnvVars.read && (
				<VariablesSection
					kicker="All environments"
					title="Project variables"
					syntax="${{project.NAME}}"
					env={project?.env}
					reveal={reveal}
					edit={
						<ProjectEnvironment projectId={projectId}>
							<Button size="xs" variant="outline">
								<Pencil />
								Edit as .env
							</Button>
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
							<Button size="xs" variant="outline">
								<Pencil />
								Edit as .env
							</Button>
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
		<StackedCard
			title={title}
			description={
				<>
					{kicker} · reference with {syntax}
				</>
			}
			action={edit}
			className="p-0"
		>
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead className="app-label w-[40%]">Name</TableHead>
						<TableHead className="app-label">Value</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.length === 0 && (
						<TableRow>
							<TableCell
								colSpan={2}
								className="py-6 text-center text-muted-foreground"
							>
								No variables yet
							</TableCell>
						</TableRow>
					)}
					{rows.map((line) => {
						const index = line.indexOf("=");
						return (
							<TableRow key={line}>
								<TableCell className="font-sans text-[13px]">
									{line.slice(0, index)}
								</TableCell>
								<TableCell className="max-w-0 truncate font-sans text-[13px] text-foreground/85">
									{reveal ? line.slice(index + 1) : "••••••••••••"}
								</TableCell>
							</TableRow>
						);
					})}
				</TableBody>
			</Table>
		</StackedCard>
	);
};
