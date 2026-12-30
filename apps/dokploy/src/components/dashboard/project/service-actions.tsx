import {
	ArrowRightLeft,
	CopyPlus,
	FolderInput,
	Link2,
	type LucideIcon,
	MoreVertical,
	Pencil,
	Play,
	RefreshCw,
	RotateCw,
	Square,
	SquareTerminal,
	Trash2,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { DockerTerminalModal } from "~/components/dashboard/settings/web-server/docker-terminal-modal";
import { DialogAction } from "~/components/shared/dialog-action";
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
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { DatabaseDeploy, isDatabaseType } from "./database-deploy";
import { DeleteServiceDialog } from "./delete-service";
import { RelocateServiceDialog } from "./relocate-service";
import { type CanvasService, describeResult } from "./services";

/** Buttons that move into the "More actions" menu when the header is narrow. */
export const HEADER_TOOLS = "contents @max-2xl/header:hidden";

// Every tool owns its dialog and trigger, so the menu presses the hidden button instead of opening the dialog itself.
const findHiddenTools = (trigger: HTMLElement | null) =>
	[
		...(trigger
			?.closest("[data-service-header]")
			?.querySelectorAll<HTMLButtonElement>("button[aria-label]") ?? []),
	].filter((button) => button.offsetParent === null);

const TRANSFER_LABEL = "Transfer to another server";

const TOOL_ICONS: Record<string, LucideIcon> = {
	"Open terminal": SquareTerminal,
	"Copy link": Link2,
	[TRANSFER_LABEL]: ArrowRightLeft,
};

interface Props {
	service: CanvasService;
	appName?: string;
	serverId?: string | null;
	composeType?: "docker-compose" | "stack";
}

export const ServiceActions = ({
	service,
	appName,
	serverId,
	composeType,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const redeployApplication = api.application.redeploy.useMutation();
	const redeployCompose = api.compose.redeploy.useMutation();
	const reloadMutations = {
		application: api.application.reload.useMutation(),
		postgres: api.postgres.reload.useMutation(),
		mysql: api.mysql.reload.useMutation(),
		mariadb: api.mariadb.reload.useMutation(),
		mongo: api.mongo.reload.useMutation(),
		redis: api.redis.reload.useMutation(),
		libsql: api.libsql.reload.useMutation(),
	};

	const run = async (
		label: string,
		action: () => Promise<unknown> | undefined,
	) => {
		await action()
			?.then(() =>
				toast.success(
					`${service.name}: ${describeResult(label.toLowerCase(), service.type)}`,
				),
			)
			.catch((error: Error) => toast.error(error.message));
		await Promise.all([
			utils.environment.one.invalidate(),
			utils[service.type].one.invalidate(),
			utils.deployment.allByType.invalidate(),
		]);
	};

	const redeploy =
		service.type === "application"
			? () => redeployApplication.mutateAsync({ applicationId: service.id })
			: service.type === "compose"
				? () => redeployCompose.mutateAsync({ composeId: service.id })
				: undefined;

	const reload =
		appName && service.type !== "compose"
			? () =>
					reloadMutations[
						service.type as keyof typeof reloadMutations
					].mutateAsync({
						[service.type === "application"
							? "applicationId"
							: `${service.type}Id`]: service.id,
						appName,
					} as never)
			: undefined;

	const [confirm, setConfirm] = useState<{
		label: string;
		description: string;
		destructive?: boolean;
		action: () => Promise<unknown> | undefined;
	} | null>(null);

	const moreRef = useRef<HTMLButtonElement>(null);
	const [hiddenTools, setHiddenTools] = useState<HTMLButtonElement[]>([]);
	const [deleting, setDeleting] = useState(false);
	const [relocating, setRelocating] = useState<"move" | "duplicate">();
	const canDeploy = !!permissions?.deployment.create;
	const canDelete = !!permissions?.service.delete;
	const canMove = !!permissions?.service.create;
	const canDuplicate = !!permissions?.project.create;

	if (!canDeploy && !canDelete && !canMove && !canDuplicate) {
		return null;
	}

	const transfer = hiddenTools.find((b) => b.ariaLabel === TRANSFER_LABEL);
	const tools = hiddenTools.filter((b) => b !== transfer);
	const toolItem = (button: HTMLButtonElement) => {
		const Icon = TOOL_ICONS[button.ariaLabel ?? ""] ?? Pencil;
		return (
			<DropdownMenuItem key={button.ariaLabel} onSelect={() => button.click()}>
				<Icon />
				{button.ariaLabel}
			</DropdownMenuItem>
		);
	};

	return (
		<>
			{canDeploy && appName && (
				<div className={HEADER_TOOLS}>
					<DockerTerminalModal
						appName={appName}
						serverId={serverId ?? ""}
						serviceId={service.id}
						appType={service.type === "compose" ? composeType : undefined}
					>
						<Button
							variant="ghost"
							size="icon-sm"
							className="size-8 text-muted-foreground"
							aria-label="Open terminal"
						>
							<SquareTerminal className="size-4" />
						</Button>
					</DockerTerminalModal>
				</div>
			)}
			<DropdownMenu
				onOpenChange={(open) =>
					open && setHiddenTools(findHiddenTools(moreRef.current))
				}
			>
				<DropdownMenuTrigger asChild>
					<Button
						ref={moreRef}
						data-more-actions
						variant="outline"
						size="icon-sm"
						className="size-8 text-muted-foreground"
						aria-label="More actions"
					>
						<MoreVertical className="size-4" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align="end"
					className="w-auto min-w-44 whitespace-nowrap"
				>
					{canDeploy && (
						<>
							{redeploy && (
								<DropdownMenuItem
									onSelect={() =>
										setConfirm({
											label: "Redeploy",
											description:
												"Rebuilds and restarts the service with its current settings.",
											action: redeploy,
										})
									}
								>
									<RefreshCw />
									Redeploy
								</DropdownMenuItem>
							)}
							{reload && (
								<DropdownMenuItem
									onSelect={() =>
										setConfirm({
											label: "Restart",
											description:
												"Restarts the service without rebuilding it.",
											action: reload,
										})
									}
								>
									<RotateCw />
									Restart
								</DropdownMenuItem>
							)}
							<DropdownMenuItem
								onSelect={() =>
									run("Start", () => runServiceAction("start", service))
								}
							>
								<Play />
								Start
							</DropdownMenuItem>
							<DropdownMenuItem
								variant="destructive"
								onSelect={() =>
									setConfirm({
										label: "Stop",
										description:
											"The service will stop serving traffic until it is started again.",
										destructive: true,
										action: () => runServiceAction("stop", service),
									})
								}
							>
								<Square />
								Stop
							</DropdownMenuItem>
						</>
					)}
					{tools.length > 0 && (
						<>
							{canDeploy && <DropdownMenuSeparator />}
							{tools.map(toolItem)}
						</>
					)}
					{(canMove || canDuplicate || transfer) && (
						<>
							{(canDeploy || tools.length > 0) && <DropdownMenuSeparator />}
							{canDuplicate && (
								<DropdownMenuItem onSelect={() => setRelocating("duplicate")}>
									<CopyPlus />
									Duplicate service…
								</DropdownMenuItem>
							)}
							{canMove && (
								<DropdownMenuItem onSelect={() => setRelocating("move")}>
									<FolderInput />
									Move to project…
								</DropdownMenuItem>
							)}
							{transfer && toolItem(transfer)}
						</>
					)}
					{canDelete && (
						<>
							{(canDeploy ||
								canMove ||
								canDuplicate ||
								hiddenTools.length > 0) && <DropdownMenuSeparator />}
							<DropdownMenuItem
								variant="destructive"
								onSelect={() => setDeleting(true)}
							>
								<Trash2 />
								Delete service
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			<DeleteServiceDialog
				service={service}
				open={deleting}
				onOpenChange={setDeleting}
			/>
			{relocating && (
				<RelocateServiceDialog
					mode={relocating}
					service={service}
					open
					onOpenChange={(open) => !open && setRelocating(undefined)}
				/>
			)}
			{!canDeploy ? null : isDatabaseType(service.type) ? (
				<DatabaseDeploy
					id={service.id}
					type={service.type}
					name={service.name}
				/>
			) : (
				<DialogAction
					title={`Deploy ${service.name}?`}
					description="This starts a new deployment of the service."
					onClick={() =>
						run("Deploy", () => runServiceAction("deploy", service))
					}
				>
					<Button size="sm" className="h-8 px-4 font-semibold">
						Deploy
					</Button>
				</DialogAction>
			)}
			<AlertDialog
				open={!!confirm}
				onOpenChange={(open) => !open && setConfirm(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.label} {service.name}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.description}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant={confirm?.destructive ? "destructive" : "default"}
							onClick={() => confirm && run(confirm.label, confirm.action)}
						>
							{confirm?.label}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
};
