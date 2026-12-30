import { projectNameSchema } from "@dokploy/server/utils/project-name-validation";
import { getRouteApi } from "@tanstack/react-router";
import { MoreHorizontal, Plus, Settings, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Row, RowList } from "~/components/shared/list-states";
import { SectionCard } from "~/components/shared/section-card";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api, type RouterOutputs } from "~/utils/api";
import { EnvironmentDialog } from "./environment-switcher";

type Environment = RouterOutputs["environment"]["byProjectId"][number];

const route = getRouteApi("/_app/project/$projectId");

export const ProjectSettings = ({ projectId }: { projectId: string }) => {
	const navigate = route.useNavigate();
	const search = route.useSearch();
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	const update = api.project.update.useMutation();
	const remove = api.project.remove.useMutation();
	const removeEnvironment = api.environment.remove.useMutation();
	const duplicateEnvironment = api.environment.duplicate.useMutation();
	const [name, setName] = useState("");
	const [nameError, setNameError] = useState<string>();
	const [editing, setEditing] = useState<{
		open: boolean;
		environment?: Environment;
	}>({ open: false });
	const [deleting, setDeleting] = useState<Environment | null>(null);
	const [description, setDescription] = useState("");

	useEffect(() => {
		setName(project?.name ?? "");
		setNameError(undefined);
		setDescription(project?.description ?? "");
	}, [project?.name, project?.description]);

	const serviceCount = (environment: Environment) =>
		environment.applications.length +
		environment.compose.length +
		environment.postgres.length +
		environment.mysql.length +
		environment.mariadb.length +
		environment.mongo.length +
		environment.redis.length +
		environment.libsql.length;
	const hasServices = environments?.some((e) => serviceCount(e) > 0);

	const onDuplicate = async (environment: Environment) => {
		await duplicateEnvironment
			.mutateAsync({
				environmentId: environment.environmentId,
				name: `${environment.name}-copy`,
			})
			.then(() => {
				toast.success("Environment duplicated");
				utils.environment.byProjectId.invalidate({ projectId });
				utils.project.all.invalidate();
			})
			.catch((error) => toast.error(error.message));
	};

	const onDeleteEnvironment = async () => {
		if (!deleting) return;
		const { environmentId } = deleting;
		await removeEnvironment
			.mutateAsync({ environmentId })
			.then(async () => {
				toast.success("Environment deleted");
				setDeleting(null);
				if (search.environmentId === environmentId) {
					await navigate({
						search: (prev) => ({
							...prev,
							environmentId: undefined,
							service: undefined,
							tab: undefined,
						}),
					});
				}
				utils.environment.byProjectId.invalidate({ projectId });
				utils.project.all.invalidate();
			})
			.catch((error) => toast.error(error.message));
	};

	return (
		<div className="mx-auto flex w-full max-w-[1200px] flex-col px-4 pt-8 pb-[72px] sm:px-10 sm:pt-10">
			<SectionCard
				icon={Settings}
				title="Project settings"
				description="Manage the details and environments of this project"
			>
				<div className="flex flex-col gap-8 p-4 sm:p-6">
					<form
						className="flex flex-col gap-4"
						onSubmit={async (e) => {
							e.preventDefault();
							const parsedName =
								name === project?.name
									? undefined
									: projectNameSchema.safeParse(name);
							if (parsedName && !parsedName.success) {
								setNameError(parsedName.error.issues[0]?.message);
								return;
							}
							setNameError(undefined);
							await update
								.mutateAsync({ projectId, name: parsedName?.data, description })
								.then(() => {
									toast.success("Project updated");
									utils.project.one.invalidate({ projectId });
								})
								.catch((error) => toast.error(error.message));
						}}
					>
						<div className="flex flex-col gap-2">
							<Label
								htmlFor="project-name"
								className="text-[14px] text-muted-foreground"
							>
								Name
							</Label>
							<Input
								id="project-name"
								value={name}
								aria-invalid={!!nameError}
								aria-describedby={nameError ? "project-name-error" : undefined}
								onChange={(e) => {
									setName(e.target.value);
									setNameError(undefined);
								}}
							/>
							{nameError && (
								<p
									id="project-name-error"
									role="alert"
									className="text-sm font-medium text-destructive"
								>
									{nameError}
								</p>
							)}
						</div>
						<div className="flex flex-col gap-2">
							<Label
								htmlFor="project-description"
								className="text-[14px] text-muted-foreground"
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
					<section className="flex flex-col gap-3 border-t border-border pt-8">
						<div className="flex items-center justify-between gap-3">
							<h2 className="text-lg font-semibold">Environments</h2>
							{permissions?.environment.create && (
								<Button
									size="sm"
									variant="outline"
									onClick={() => setEditing({ open: true })}
								>
									<Plus />
									New environment
								</Button>
							)}
						</div>
						<RowList>
							{environments?.map((environment) => (
								<Row
									key={environment.environmentId}
									title={
										<>
											<span className="truncate">{environment.name}</span>
											{environment.isDefault && (
												<span className="font-sans text-[12px] text-muted-foreground/70">
													DEFAULT
												</span>
											)}
										</>
									}
									meta={environment.description || undefined}
									status={
										<span className="font-sans text-xs text-muted-foreground">
											{serviceCount(environment)}{" "}
											{serviceCount(environment) === 1 ? "service" : "services"}
										</span>
									}
									actions={
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<Button
													variant="ghost"
													size="icon-sm"
													className="size-8 text-muted-foreground"
													aria-label={`Actions for ${environment.name}`}
												>
													<MoreHorizontal className="size-4" />
												</Button>
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end" className="w-40">
												{!environment.isDefault && (
													<DropdownMenuItem
														onSelect={() =>
															setEditing({ open: true, environment })
														}
													>
														Edit
													</DropdownMenuItem>
												)}
												{permissions?.environment.create && (
													<DropdownMenuItem
														onSelect={() => onDuplicate(environment)}
													>
														Duplicate
													</DropdownMenuItem>
												)}
												{permissions?.environment.delete &&
													!environment.isDefault && (
														<DropdownMenuItem
															className="text-destructive focus:text-destructive"
															onSelect={() => setDeleting(environment)}
														>
															Delete
														</DropdownMenuItem>
													)}
											</DropdownMenuContent>
										</DropdownMenu>
									}
								/>
							))}
						</RowList>
						<EnvironmentDialog
							projectId={projectId}
							environment={editing.environment}
							open={editing.open}
							onOpenChange={(open) => setEditing((prev) => ({ ...prev, open }))}
						/>
						<AlertDialog
							open={!!deleting}
							onOpenChange={(open) => !open && setDeleting(null)}
						>
							<AlertDialogContent>
								<AlertDialogHeader>
									<AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
									<AlertDialogDescription>
										{deleting && serviceCount(deleting) > 0
											? "This environment still has services. Delete them first."
											: "This removes the environment and its variables."}
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel>Cancel</AlertDialogCancel>
									<AlertDialogAction
										variant="destructive"
										disabled={!deleting || serviceCount(deleting) > 0}
										onClick={onDeleteEnvironment}
									>
										Delete
									</AlertDialogAction>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AlertDialog>
					</section>
					{permissions?.project.delete && (
						<div className="flex flex-wrap items-center gap-4 border border-destructive/40 p-5 rounded-lg">
							<div className="flex flex-1 flex-col gap-1">
								<span className="text-sm font-semibold">Delete project</span>
								<span className="text-[14px] text-muted-foreground">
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
											navigate({ to: "/projects" });
										})
										.catch((error) => toast.error(error.message));
								}}
							>
								<Button variant="destructive" size="sm" disabled={hasServices}>
									<Trash2 />
									Delete project
								</Button>
							</DialogAction>
						</div>
					)}
				</div>
			</SectionCard>
		</div>
	);
};
