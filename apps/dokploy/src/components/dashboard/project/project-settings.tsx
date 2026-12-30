import { projectIconSchema } from "@dokploy/server/utils/project-icon-validation";
import { projectNameSchema } from "@dokploy/server/utils/project-name-validation";
import { getRouteApi } from "@tanstack/react-router";
import { CopyPlus, MoreVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Row, RowList } from "~/components/shared/list-states";
import { ProjectAvatar } from "~/components/shared/project-avatar";
import {
	CardFooterRow,
	SettingRow,
	StackedCard,
} from "~/components/shared/stacked-card";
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
	const [icon, setIcon] = useState("");
	const [iconError, setIconError] = useState<string>();

	useEffect(() => {
		setName(project?.name ?? "");
		setNameError(undefined);
		setDescription(project?.description ?? "");
		setIcon(project?.icon ?? "");
		setIconError(undefined);
	}, [project?.name, project?.description, project?.icon]);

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
		<>
			<StackedCard title="General" className="p-0">
				<form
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
						const parsedIcon = projectIconSchema.safeParse(icon);
						if (!parsedIcon.success) {
							setIconError(parsedIcon.error.issues[0]?.message);
							return;
						}
						setIconError(undefined);
						await update
							.mutateAsync({
								projectId,
								name: parsedName?.data,
								description,
								icon: parsedIcon.data,
							})
							.then(() => {
								toast.success("Project updated");
								utils.project.one.invalidate({ projectId });
								utils.project.all.invalidate();
								utils.environment.one.invalidate();
							})
							.catch((error) => toast.error(error.message));
					}}
				>
					<SettingRow title="Name" htmlFor="project-name">
						<div className="w-full sm:w-[340px] sm:flex-none">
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
					</SettingRow>
					<SettingRow title="Description" htmlFor="project-description">
						<div className="w-full sm:w-[340px] sm:flex-none">
							<Input
								id="project-description"
								value={description}
								onChange={(e) => setDescription(e.target.value)}
							/>
						</div>
					</SettingRow>
					<SettingRow title="Icon" htmlFor="project-icon">
						<div className="w-full sm:w-[340px] sm:flex-none">
							<div className="flex items-center gap-3">
								<ProjectAvatar
									name={name}
									icon={projectIconSchema.safeParse(icon).data}
									className="size-10 rounded-md border border-input bg-muted text-[15px] font-medium"
								/>
								<Input
									id="project-icon"
									value={icon}
									placeholder="https://example.com/logo.png"
									aria-invalid={!!iconError}
									aria-describedby={
										iconError ? "project-icon-error" : undefined
									}
									onChange={(e) => {
										setIcon(e.target.value);
										setIconError(undefined);
									}}
								/>
							</div>
							{iconError && (
								<p
									id="project-icon-error"
									role="alert"
									className="text-sm font-medium text-destructive"
								>
									{iconError}
								</p>
							)}
						</div>
					</SettingRow>
					{permissions?.project.create && (
						<CardFooterRow>
							<Button type="submit" size="sm" isLoading={update.isPending}>
								Save
							</Button>
						</CardFooterRow>
					)}
				</form>
			</StackedCard>
			<StackedCard
				title="Environments"
				className="p-0"
				action={
					permissions?.environment.create && (
						<Button
							size="sm"
							variant="outline"
							onClick={() => setEditing({ open: true })}
						>
							<Plus />
							New environment
						</Button>
					)
				}
			>
				<RowList>
					{environments?.map((environment) => (
						<Row
							key={environment.environmentId}
							title={
								<>
									<span className="truncate">{environment.name}</span>
									{environment.isDefault && (
										<span className="font-sans text-[11px] text-muted-foreground/70">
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
											<MoreVertical className="size-4" />
										</Button>
									</DropdownMenuTrigger>
									<DropdownMenuContent align="end" className="w-40">
										{!environment.isDefault && (
											<DropdownMenuItem
												onSelect={() => setEditing({ open: true, environment })}
											>
												<Pencil />
												Edit environment
											</DropdownMenuItem>
										)}
										{permissions?.environment.create && (
											<DropdownMenuItem
												onSelect={() => onDuplicate(environment)}
											>
												<CopyPlus />
												Duplicate environment
											</DropdownMenuItem>
										)}
										{permissions?.environment.delete &&
											!environment.isDefault && (
												<DropdownMenuItem
													variant="destructive"
													onSelect={() => setDeleting(environment)}
												>
													<Trash2 />
													Delete environment
												</DropdownMenuItem>
											)}
									</DropdownMenuContent>
								</DropdownMenu>
							}
						/>
					))}
				</RowList>
			</StackedCard>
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
			{permissions?.project.delete && (
				<StackedCard title="Danger zone" className="p-0">
					<SettingRow
						title="Delete project"
						description={
							hasServices
								? "Delete every service in all environments first."
								: "This removes the project and its environments."
						}
					>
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
					</SettingRow>
				</StackedCard>
			)}
		</>
	);
};
