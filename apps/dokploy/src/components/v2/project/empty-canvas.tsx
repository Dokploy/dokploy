import {
	ArrowRight,
	Boxes,
	Database,
	FileInput,
	type LucideIcon,
	PuzzleIcon,
	Rocket,
} from "lucide-react";
import { forwardRef } from "react";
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

export const EmptyCanvas = ({ environmentId, projectName }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreate = !!permissions?.service.create;

	return (
		<div className="absolute inset-0 flex items-center justify-center overflow-y-auto p-6">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 bg-[radial-gradient(color-mix(in_srgb,var(--v2-text)_24%,transparent)_1px,transparent_1px)] bg-size-[22px_22px] mask-[radial-gradient(ellipse_70%_60%_at_50%_50%,black_25%,transparent_100%)]"
			/>
			<div className="relative flex w-[720px] max-w-full flex-col gap-6">
				<div className="flex flex-col gap-1.5">
					<h2 className="text-2xl font-medium tracking-[-0.02em]">
						Deploy your first service
					</h2>
					<p className="text-sm text-v2-muted">
						{canCreate
							? "Pick what to run in this environment. You can add more later."
							: "This environment has no services yet."}
					</p>
				</div>
				{canCreate && (
					<>
						<div className="grid gap-3 sm:grid-cols-3">
							<AddApplication
								environmentId={environmentId}
								projectName={projectName}
								trigger={
									<ServiceCard
										icon={Rocket}
										title="Application"
										description="From a Git repository or a Docker image."
									/>
								}
							/>
							<AddDatabase
								environmentId={environmentId}
								projectName={projectName}
								trigger={
									<ServiceCard
										icon={Database}
										title="Database"
										description="Postgres, MySQL, MariaDB, Mongo, Redis or libSQL."
									/>
								}
							/>
							<AddCompose
								environmentId={environmentId}
								projectName={projectName}
								trigger={
									<ServiceCard
										icon={Boxes}
										title="Compose"
										description="A multi-container stack from a compose file."
									/>
								}
							/>
						</div>
						<div className="grid gap-3 sm:grid-cols-2">
							<AddTemplate
								environmentId={environmentId}
								trigger={
									<ServiceRow icon={PuzzleIcon} title="Start from a template" />
								}
							/>
							<AddImport
								environmentId={environmentId}
								projectName={projectName}
								trigger={
									<ServiceRow
										icon={FileInput}
										title="Import a compose export"
									/>
								}
							/>
						</div>
					</>
				)}
			</div>
		</div>
	);
};

const ServiceCard = forwardRef<
	HTMLButtonElement,
	{ icon: LucideIcon; title: string; description: string }
>(({ icon: Icon, title, description, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		{...props}
		className="group flex flex-col gap-6 rounded-lg border border-v2-border bg-v2-surface p-4 text-left transition-colors hover:border-v2-border-strong hover:bg-v2-hover"
	>
		<span className="flex size-9 items-center justify-center rounded-md border border-v2-border bg-v2-bg text-v2-muted transition-colors group-hover:text-v2-text">
			<Icon className="size-4" />
		</span>
		<span className="flex flex-col gap-1">
			<span className="text-sm font-medium text-v2-text">{title}</span>
			<span className="text-[13px] leading-snug text-v2-muted">
				{description}
			</span>
		</span>
	</button>
));
ServiceCard.displayName = "ServiceCard";

const ServiceRow = forwardRef<
	HTMLButtonElement,
	{ icon: LucideIcon; title: string }
>(({ icon: Icon, title, ...props }, ref) => (
	<button
		ref={ref}
		type="button"
		{...props}
		className="group flex h-11 items-center gap-3 rounded-lg border border-v2-border bg-v2-surface px-4 text-left text-sm transition-colors hover:border-v2-border-strong hover:bg-v2-hover"
	>
		<Icon className="size-4 text-v2-muted group-hover:text-v2-text" />
		<span className="flex-1 text-v2-text">{title}</span>
		<ArrowRight className="size-3.5 text-v2-faint transition-colors group-hover:text-v2-text" />
	</button>
));
ServiceRow.displayName = "ServiceRow";
