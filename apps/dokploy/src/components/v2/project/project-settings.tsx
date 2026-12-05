import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api } from "~/utils/api";

interface Props {
	projectId: string;
}

export const ProjectSettings = ({ projectId }: Props) => {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const updateProject = api.project.update.useMutation();
	const removeProject = api.project.remove.useMutation();
	const removeEnvironment = api.environment.remove.useMutation();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");

	useEffect(() => {
		setName(project?.name ?? "");
		setDescription(project?.description ?? "");
	}, [project?.name, project?.description]);

	const save = async () => {
		await updateProject
			.mutateAsync({ projectId, name: name.trim(), description })
			.then(() => {
				toast.success("Project updated");
				utils.project.one.invalidate({ projectId });
			})
			.catch((error: Error) => toast.error(error.message));
	};

	const deleteProject = async () => {
		await removeProject
			.mutateAsync({ projectId })
			.then(() => {
				toast.success("Project deleted");
				utils.project.all.invalidate();
				navigate({ to: "/v2/projects" });
			})
			.catch((error: Error) => toast.error(error.message));
	};

	const deleteEnvironment = async (environmentId: string) => {
		await removeEnvironment
			.mutateAsync({ environmentId })
			.then(() => {
				toast.success("Environment deleted");
				utils.project.one.invalidate({ projectId });
				utils.environment.byProjectId.invalidate({ projectId });
			})
			.catch((error: Error) => toast.error(error.message));
	};

	const serviceCount = (
		environment: NonNullable<typeof project>["environments"][number],
	) =>
		environment.applications.length +
		environment.compose.length +
		environment.postgres.length +
		environment.mysql.length +
		environment.mariadb.length +
		environment.mongo.length +
		environment.redis.length +
		environment.libsql.length;
	const hasServices = !!project?.environments.some(
		(environment) => serviceCount(environment) > 0,
	);

	return (
		<div className="v2-fade-up mx-auto flex w-full max-w-[760px] flex-col gap-9 px-6 py-8 max-md:px-4">
			<div className="flex flex-col gap-2">
				<span className="v2-label">{project?.name}</span>
				<h1 className="text-[28px] font-medium tracking-[-0.03em]">
					Project settings
				</h1>
			</div>

			<form
				className="flex flex-col gap-4"
				onSubmit={(e) => {
					e.preventDefault();
					save();
				}}
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor="project-name">Name</Label>
					<Input
						id="project-name"
						value={name}
						onChange={(e) => setName(e.target.value)}
						disabled={!permissions?.project.create}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor="project-description">Description</Label>
					<Input
						id="project-description"
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						disabled={!permissions?.project.create}
					/>
				</div>
				{permissions?.project.create && (
					<Button
						type="submit"
						className="self-end"
						disabled={!name.trim()}
						isLoading={updateProject.isPending}
					>
						Save
					</Button>
				)}
			</form>

			<section className="flex flex-col gap-3">
				<h2 className="text-[15px] font-semibold">Environments</h2>
				<div className="border border-v2-line">
					{project?.environments.map((environment) => (
						<div
							key={environment.environmentId}
							className="flex flex-wrap items-center gap-3 border-b border-v2-line px-4 py-3.5 last:border-b-0"
						>
							<span className="text-sm font-semibold">{environment.name}</span>
							<span className="font-mono-v2 text-[11px] text-v2-muted">
								{serviceCount(environment)} services
								{environment.isDefault && " · default"}
							</span>
							{permissions?.environment.delete && !environment.isDefault && (
								<DialogAction
									title={`Delete ${environment.name}?`}
									description="The environment must have no services. This cannot be undone."
									onClick={() => deleteEnvironment(environment.environmentId)}
								>
									<Button variant="outline" size="sm" className="ml-auto">
										Delete
									</Button>
								</DialogAction>
							)}
						</div>
					))}
				</div>
			</section>

			{permissions?.project.delete && (
				<div className="flex flex-wrap items-center gap-3 border border-v2-err/40 px-4.5 py-4">
					<div className="flex flex-[1_1_280px] flex-col gap-1">
						<span className="text-sm font-semibold">Delete project</span>
						<span className="text-[13px] text-v2-muted">
							{hasServices
								? "Delete every service in all environments first."
								: "Removes the project and its environments."}
						</span>
					</div>
					<DialogAction
						title="Delete this project?"
						description="This action cannot be undone."
						onClick={deleteProject}
					>
						<Button variant="destructive" disabled={hasServices}>
							Delete project
						</Button>
					</DialogAction>
				</div>
			)}
		</div>
	);
};
