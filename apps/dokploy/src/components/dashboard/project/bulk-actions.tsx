import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { VERIFICATION_CANCELLED_MESSAGE } from "~/lib/sensitive-action";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import type { CanvasService } from "./services";

const ACTIONS = {
	start: {
		label: "Start",
		done: "started",
		description: "Starts the containers of every selected service.",
	},
	deploy: {
		label: "Deploy",
		done: "queued for deployment",
		description: "This starts a new deployment of every selected service.",
	},
	stop: {
		label: "Stop",
		done: "stopped",
		description:
			"The services will stop serving traffic until they are started again.",
	},
	move: {
		label: "Move",
		done: "moved",
		description:
			"The services keep their settings, containers and data. Only the environment they belong to changes.",
	},
	duplicate: {
		label: "Duplicate",
		done: "duplicated",
		description:
			"Creates copies with the same settings, domains and mounts. The copies are not deployed until you deploy them.",
	},
	delete: {
		label: "Delete",
		done: "deleted",
		description:
			"This removes the services, their deployments and their containers. It can't be undone.",
	},
};

type BulkAction = keyof typeof ACTIONS;

const countServices = (count: number) =>
	`${count} ${count === 1 ? "service" : "services"}`;

interface Props {
	services: CanvasService[];
	environmentId: string;
	onDone: (failedIds: string[]) => void;
}

export const BulkActions = ({ services, environmentId, onDone }: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const duplicate = api.project.duplicate.useMutation();
	const [action, setAction] = useState<BulkAction>("start");
	const [open, setOpen] = useState(false);
	const [targetId, setTargetId] = useState("");
	const [deleteVolumes, setDeleteVolumes] = useState(false);
	const [pending, setPending] = useState(false);

	const relocating = action === "move" || action === "duplicate";
	const { data: projects } = api.project.all.useQuery(undefined, {
		enabled: open && relocating,
	});

	const { label, done, description } = ACTIONS[action];
	const destructive = action === "stop" || action === "delete";
	const deploying =
		action === "delete" ? services.filter((s) => s.status === "running") : [];

	const openDialog = (next: BulkAction) => {
		setAction(next);
		setTargetId("");
		setDeleteVolumes(false);
		setOpen(true);
	};

	const runEach = async (each: Exclude<BulkAction, "duplicate">) => {
		const failedIds: string[] = [];
		for (const [index, service] of services.entries()) {
			try {
				await runServiceAction(each, service, {
					deleteVolumes,
					targetEnvironmentId: targetId,
				});
			} catch (error) {
				const { message } = error as Error;
				if (message === VERIFICATION_CANCELLED_MESSAGE) {
					toast.error(message);
					failedIds.push(...services.slice(index).map((s) => s.id));
					break;
				}
				toast.error(`${service.name}: ${message}`);
				failedIds.push(service.id);
			}
		}
		return failedIds;
	};

	const runDuplicate = async () => {
		try {
			// With duplicateInSameProject, sourceEnvironmentId is where the copies are created.
			await duplicate.mutateAsync({
				sourceEnvironmentId: targetId,
				name: "Bulk duplicate",
				includeServices: true,
				selectedServices: services.map(({ id, type }) => ({ id, type })),
				duplicateInSameProject: true,
			});
			return [];
		} catch (error) {
			toast.error((error as Error).message);
			return services.map((s) => s.id);
		}
	};

	const onConfirm = async () => {
		setPending(true);
		const failedIds =
			action === "duplicate" ? await runDuplicate() : await runEach(action);
		const succeeded = services.length - failedIds.length;
		if (succeeded > 0) toast.success(`${countServices(succeeded)} ${done}`);
		await Promise.all([
			utils.environment.one.invalidate(),
			utils.environment.byProjectId.invalidate(),
			utils.project.all.invalidate(),
			utils.project.one.invalidate(),
			...[...new Set(services.map((s) => s.type))].map((type) =>
				utils[type].one.invalidate(),
			),
		]);
		setPending(false);
		setOpen(false);
		onDone(failedIds);
	};

	const canDeploy = !!permissions?.deployment.create;
	const canMove = !!permissions?.service.create;
	const canDuplicate = !!permissions?.project.create;
	const canDelete = !!permissions?.service.delete;

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="outline"
						size="sm"
						className="h-8"
						disabled={services.length === 0}
					>
						Bulk actions
						<ChevronDown />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-44">
					{canDeploy && (
						<>
							<DropdownMenuItem onSelect={() => openDialog("start")}>
								Start
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => openDialog("deploy")}>
								Deploy
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => openDialog("stop")}>
								Stop
							</DropdownMenuItem>
						</>
					)}
					{canDeploy && (canMove || canDuplicate) && <DropdownMenuSeparator />}
					{canMove && (
						<DropdownMenuItem onSelect={() => openDialog("move")}>
							Move to…
						</DropdownMenuItem>
					)}
					{canDuplicate && (
						<DropdownMenuItem onSelect={() => openDialog("duplicate")}>
							Duplicate…
						</DropdownMenuItem>
					)}
					{canDelete && (
						<>
							{(canDeploy || canMove || canDuplicate) && (
								<DropdownMenuSeparator />
							)}
							<DropdownMenuItem
								className="text-destructive focus:text-destructive focus:**:text-destructive!"
								onSelect={() => openDialog("delete")}
							>
								Delete
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>
							{label} {countServices(services.length)}?
						</DialogTitle>
						<DialogDescription>{description}</DialogDescription>
					</DialogHeader>
					<ul className="max-h-48 overflow-y-auto rounded-md border px-3 py-2 text-sm">
						{services.map((service) => (
							<li key={service.id} className="truncate py-0.5">
								{service.name}
							</li>
						))}
					</ul>
					{relocating && (
						<div className="grid gap-2">
							<span className="app-label">Target environment</span>
							<Select value={targetId} onValueChange={setTargetId}>
								<SelectTrigger
									aria-label="Target environment"
									className="w-full"
								>
									<SelectValue placeholder="Select an environment" />
								</SelectTrigger>
								<SelectContent>
									{projects?.flatMap((project) =>
										project.environments.map((env) => (
											<SelectItem
												key={env.environmentId}
												value={env.environmentId}
												disabled={
													action === "move" &&
													env.environmentId === environmentId
												}
											>
												{project.name} / {env.name}
												{env.environmentId === environmentId && (
													<span className="text-muted-foreground/70">
														(current)
													</span>
												)}
											</SelectItem>
										)),
									)}
								</SelectContent>
							</Select>
						</div>
					)}
					{action === "delete" &&
						services.some((s) => s.type === "compose") && (
							<label
								htmlFor="bulk-delete-volumes"
								className="flex items-center gap-2 text-sm text-muted-foreground"
							>
								<Checkbox
									id="bulk-delete-volumes"
									checked={deleteVolumes}
									onCheckedChange={(checked) =>
										setDeleteVolumes(checked === true)
									}
								/>
								Also delete the volumes of compose services
							</label>
						)}
					{deploying.length > 0 && (
						<p className="text-sm text-destructive">
							Still deploying, wait for them or stop them first:{" "}
							{deploying.map((s) => s.name).join(", ")}
						</p>
					)}
					<DialogFooter>
						<Button
							variant="secondary"
							disabled={pending}
							onClick={() => setOpen(false)}
						>
							Cancel
						</Button>
						<Button
							variant={destructive ? "destructive" : "default"}
							isLoading={pending}
							disabled={(relocating && !targetId) || deploying.length > 0}
							onClick={onConfirm}
						>
							{label}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
};
