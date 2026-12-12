import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api } from "~/utils/api";

export const ProjectSettings = ({ projectId }: { projectId: string }) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	const update = api.project.update.useMutation();
	const remove = api.project.remove.useMutation();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");

	useEffect(() => {
		setName(project?.name ?? "");
		setDescription(project?.description ?? "");
	}, [project?.name, project?.description]);

	const serviceCount = (
		environment: NonNullable<typeof environments>[number],
	) =>
		environment.applications.length +
		environment.compose.length +
		environment.postgres.length +
		environment.mysql.length +
		environment.mariadb.length +
		environment.mongo.length +
		environment.redis.length +
		environment.libsql.length;
	const hasServices = environments?.some((e) => serviceCount(e) > 0);

	return (
		<div className="v2-fade-up mx-auto flex w-full max-w-[760px] flex-col gap-8 px-4 py-10 sm:px-6">
			<div className="flex flex-col gap-2">
				<span className="v2-label">{project?.name}</span>
				<h1 className="text-[32px] leading-[1.1] font-medium tracking-[-0.03em]">
					Project settings
				</h1>
			</div>
			<form
				className="flex flex-col gap-4 border border-v2-border bg-v2-surface p-6 max-sm:p-4 rounded-lg"
				onSubmit={async (e) => {
					e.preventDefault();
					await update
						.mutateAsync({ projectId, name, description })
						.then(() => {
							toast.success("Project updated");
							utils.project.one.invalidate({ projectId });
						})
						.catch((error) => toast.error(error.message));
				}}
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor="project-name" className="text-[13px] text-v2-muted">
						Name
					</Label>
					<Input
						id="project-name"
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label
						htmlFor="project-description"
						className="text-[13px] text-v2-muted"
					>
						Description
					</Label>
					<Input
						id="project-description"
						value={description}
						onChange={(e) => setDescription(e.target.value)}
					/>
				</div>
				{permissions?.project.create && (
					<Button
						type="submit"
						size="sm"
						className="self-end"
						isLoading={update.isPending}
					>
						Save
					</Button>
				)}
			</form>
			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">Environments</h2>
				<div className="border border-v2-border overflow-hidden rounded-lg">
					{environments?.map((environment) => (
						<div
							key={environment.environmentId}
							className="flex items-center gap-3 border-b border-v2-line px-4 py-3 last:border-b-0"
						>
							<span className="text-sm font-medium">{environment.name}</span>
							{environment.isDefault && (
								<span className="font-mono-v2 text-[11px] text-v2-faint">
									DEFAULT
								</span>
							)}
							<span className="flex-1" />
							<span className="font-mono-v2 text-xs text-v2-muted">
								{serviceCount(environment)} services
							</span>
						</div>
					))}
				</div>
			</section>
			{permissions?.project.delete && (
				<div className="flex flex-wrap items-center gap-4 border border-v2-err/40 p-5 rounded-lg">
					<div className="flex flex-1 flex-col gap-1">
						<span className="text-sm font-semibold">Delete project</span>
						<span className="text-[13px] text-v2-muted">
							{hasServices
								? "Delete every service in all environments first."
								: "This removes the project and its environments."}
						</span>
					</div>
					<DialogAction
						title="Delete this project?"
						type="destructive"
						disabled={hasServices}
						onClick={async () => {
							await remove
								.mutateAsync({ projectId })
								.then(() => {
									toast.success("Project deleted");
									utils.project.all.invalidate();
									navigate({ to: "/v2/projects" });
								})
								.catch((error) => toast.error(error.message));
						}}
					>
						<Button variant="destructive" size="sm" disabled={hasServices}>
							Delete project
						</Button>
					</DialogAction>
				</div>
			)}
		</div>
	);
};
