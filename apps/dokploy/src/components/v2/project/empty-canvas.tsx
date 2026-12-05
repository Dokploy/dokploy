import {
	CircuitBoard,
	Database,
	FileInput,
	Folder,
	type LucideIcon,
	PuzzleIcon,
} from "lucide-react";
import { AddApplication } from "~/components/dashboard/project/add-application";
import { AddCompose } from "~/components/dashboard/project/add-compose";
import { AddDatabase } from "~/components/dashboard/project/add-database";
import { AddImport } from "~/components/dashboard/project/add-import";
import { AddTemplate } from "~/components/dashboard/project/add-template";
import { api } from "~/utils/api";

interface Props {
	environmentId: string;
	environmentName?: string;
	projectName?: string;
}

interface OptionProps {
	icon: LucideIcon;
	title: string;
	description: string;
}

const Option = ({ icon: Icon, title, description, ...props }: OptionProps) => (
	<button
		type="button"
		{...props}
		className="flex min-h-[104px] flex-col items-start gap-2.5 border border-v2-line-2 bg-v2-surface p-3.5 text-left transition-colors hover:border-v2-border-strong hover:bg-v2-hover"
	>
		<span className="flex size-8 items-center justify-center bg-v2-hover ring-1 ring-inset ring-v2-border">
			<Icon className="size-4" />
		</span>
		<span className="flex flex-col gap-0.5">
			<span className="text-sm font-semibold">{title}</span>
			<span className="text-xs leading-snug text-v2-muted">{description}</span>
		</span>
	</button>
);

export const EmptyCanvas = ({
	environmentId,
	environmentName,
	projectName,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreate = !!permissions?.service.create;

	return (
		<div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(rgba(255,255,255,0.1)_1px,transparent_1px)] bg-size-[22px_22px] p-6">
			<div className="v2-fade-up flex w-[640px] max-w-full flex-col gap-5 border border-v2-border bg-v2-surface/90 p-7 backdrop-blur-sm max-sm:p-5">
				<div className="flex flex-col gap-2">
					<span className="v2-label">
						{[projectName, environmentName, "empty"]
							.filter(Boolean)
							.join(" · ")}
					</span>
					<h2 className="text-[28px] font-medium tracking-[-0.03em]">
						What do you want to deploy?
					</h2>
					<p className="text-sm leading-relaxed text-v2-muted">
						{canCreate
							? "Start with one service. Add databases and more services on this canvas afterwards."
							: "This environment has no services yet."}
					</p>
				</div>
				{canCreate && (
					<>
						<div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
							<AddApplication
								environmentId={environmentId}
								projectName={projectName}
							>
								<Option
									icon={Folder}
									title="Application"
									description="From a Git repository, Docker image or Dockerfile"
								/>
							</AddApplication>
							<AddDatabase
								environmentId={environmentId}
								projectName={projectName}
							>
								<Option
									icon={Database}
									title="Database"
									description="PostgreSQL, MySQL, MariaDB, MongoDB, Redis or libSQL"
								/>
							</AddDatabase>
							<AddCompose
								environmentId={environmentId}
								projectName={projectName}
							>
								<Option
									icon={CircuitBoard}
									title="Docker Compose"
									description="A docker-compose.yml or Stack file"
								/>
							</AddCompose>
							<AddTemplate environmentId={environmentId}>
								<Option
									icon={PuzzleIcon}
									title="Template"
									description="Pre-configured open source apps"
								/>
							</AddTemplate>
							<AddImport
								environmentId={environmentId}
								projectName={projectName}
							>
								<Option
									icon={FileInput}
									title="Import"
									description="A base64 compose export"
								/>
							</AddImport>
						</div>
						<span className="v2-label text-v2-faint">
							Add more later with Create, top right
						</span>
					</>
				)}
			</div>
		</div>
	);
};
