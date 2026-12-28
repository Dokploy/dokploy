import { getRouteApi } from "@tanstack/react-router";
import { MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Row, RowList } from "~/components/shared/list-states";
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
	const [editing, setEditing] = useState<{
		open: boolean;
		environment?: Environment;
	}>({ open: false });
	const [deleting, setDeleting] = useState<Environment | null>(null);
	const [description, setDescription] = useState("");

	useEffect(() => {
		setName(project?.name ?? "");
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
		<div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-4 pt-6 pb-16 sm:px-6">
			<h1 className="text-xl font-semibold tracking-[-0.01em]">
				Project settings
			</h1>
			<StackedCard title="General" className="p-0">
				<form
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
					<SettingRow title="Name" htmlFor="project-name">
						<div className="w-full sm:w-[340px] sm:flex-none">
							<Input
								id="project-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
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
					{permissions?.project.create && (
						<CardFooterRow>
							<Button type="submit" size="xs" isLoading={update.isPending}>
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
							size="xs"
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
											<MoreHorizontal className="size-4" />
										</Button>
									</DropdownMenuTrigger>
									<DropdownMenuContent align="end" className="w-40">
										{!environment.isDefault && (
											<DropdownMenuItem
												onSelect={() => setEditing({ open: true, environment })}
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
		</div>
	);
};
