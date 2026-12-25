import { LayoutGrid, List, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ListLoader } from "~/components/shared/list-states";
import { ViewToggle } from "~/components/shared/view-toggle";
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
import { api } from "~/utils/api";
import { useServiceActions } from "~/utils/hooks/use-service-actions";
import { useStoredView } from "~/utils/hooks/use-stored-view";
import { BulkActions, type BulkDialog } from "./bulk-actions";
import { Canvas } from "./canvas";
import { CreateServiceMenu } from "./create-service-menu";
import { DeleteServiceDialog } from "./delete-service";
import { RelocateServiceDialog } from "./relocate-service";
import { ServiceChips } from "./service-chips";
import { ServiceDetails } from "./service-details";
import type { CanvasService, ServiceNodeAction } from "./services";
import { ServicesList } from "./services-list";

interface Props {
	services: CanvasService[];
	selected?: CanvasService;
	environmentId: string;
	environmentName?: string;
	projectName?: string;
	loading?: boolean;
	onOpen: (serviceId: string | undefined, tab?: string) => void;
}

const VIEWS = [
	{ value: "canvas", label: "Canvas view", icon: Workflow },
	{ value: "grid", label: "Grid view", icon: LayoutGrid },
	{ value: "list", label: "List view", icon: List },
] as const;

export const ServicesView = ({
	services,
	selected,
	environmentId,
	environmentName,
	projectName,
	loading,
	onOpen,
}: Props) => {
	const utils = api.useUtils();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { runServiceAction } = useServiceActions();
	const canDeploy = !!permissions?.deployment.create;
	const canMove = !!permissions?.service.create;
	const canDuplicate = !!permissions?.project.create;
	const canDelete = !!permissions?.service.delete;
	const canCheck = canDeploy || canMove || canDuplicate || canDelete;
	const [view, setView] = useStoredView(
		"project-services-view",
		["canvas", "grid", "list"],
		() => (window.innerWidth < 768 ? "list" : "grid"),
	);
	const [confirm, setConfirm] = useState<{
		services: CanvasService[];
		action: "deploy" | "stop";
	} | null>(null);
	const [dialog, setDialog] = useState<{
		services: CanvasService[];
		mode: BulkDialog;
	} | null>(null);
	const [checkedIds, setCheckedIds] = useState<string[]>([]);
	const [running, setRunning] = useState(false);
	const checked = services.filter((s) => checkedIds.includes(s.id));

	const onCheck = (ids: string[], value: boolean) =>
		setCheckedIds((prev) => [
			...prev.filter((id) => !ids.includes(id)),
			...(value ? ids : []),
		]);

	const runAction = async (
		targets: CanvasService[],
		action: ServiceNodeAction,
	) => {
		setRunning(true);
		const succeeded: CanvasService[] = [];
		for (const service of targets) {
			try {
				await runServiceAction(action, service);
				succeeded.push(service);
			} catch (error) {
				toast.error(`${service.name}: ${(error as Error).message}`);
			}
		}
		setRunning(false);
		if (succeeded.length > 0) {
			toast.success(
				succeeded.length === 1
					? `${succeeded[0]?.name}: ${action} requested`
					: `${succeeded.length} services: ${action} requested`,
			);
		}
		if (targets.length > 1) {
			onCheck(
				succeeded.map((s) => s.id),
				false,
			);
		}
		await Promise.all([
			utils.environment.one.invalidate({ environmentId }),
			...[...new Set(targets.map((s) => s.type))].map((type) =>
				utils[type].one.invalidate(),
			),
		]);
	};

	const requestAction = (
		targets: CanvasService[],
		action: ServiceNodeAction,
	) =>
		action === "start"
			? runAction(targets, action)
			: setConfirm({ services: targets, action });
	const onAction = (service: CanvasService, action: ServiceNodeAction) =>
		requestAction([service], action);

	const onDelete = canDelete
		? (service: CanvasService) =>
				setDialog({ services: [service], mode: "delete" })
		: undefined;

	const controls = (
		<div className="flex items-center gap-2">
			<ViewToggle value={view} onChange={setView} options={VIEWS} />
			<CreateServiceMenu
				environmentId={environmentId}
				projectName={projectName}
			/>
		</div>
	);

	return (
		<>
			{view === "canvas" || (!loading && services.length === 0) ? (
				<Canvas
					services={services}
					selectedId={selected?.id}
					environmentId={environmentId}
					environmentName={environmentName}
					projectName={projectName}
					loading={loading}
					canDeploy={canDeploy}
					canCheck={canCheck}
					checkedIds={checkedIds}
					onCheck={onCheck}
					controls={controls}
					onOpen={onOpen}
					onAction={onAction}
					onDelete={onDelete}
				/>
			) : (
				<div className="min-w-0 flex-1 overflow-y-auto">
					<div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-4 pt-5 pb-28 sm:px-6">
						{loading ? (
							<ListLoader rows={5} />
						) : (
							<ServicesList
								layout={view}
								key={environmentId}
								services={services}
								selectedId={selected?.id}
								canDeploy={canDeploy}
								canCheck={canCheck}
								checkedIds={checkedIds}
								onCheck={onCheck}
								controls={controls}
								onOpen={onOpen}
								onAction={onAction}
								onDelete={onDelete}
							/>
						)}
					</div>
				</div>
			)}
			{checked.length > 0 && !selected && (
				<BulkActions
					count={checked.length}
					total={services.length}
					running={running}
					onSelectAll={
						view === "canvas"
							? () => setCheckedIds(services.map((s) => s.id))
							: undefined
					}
					onClear={() => setCheckedIds([])}
					onAction={
						canDeploy ? (action) => requestAction(checked, action) : undefined
					}
					dialogs={[
						...(canMove ? (["move"] as const) : []),
						...(canDuplicate ? (["duplicate"] as const) : []),
						...(canDelete ? (["delete"] as const) : []),
					]}
					onDialog={(mode) => setDialog({ services: checked, mode })}
				/>
			)}
			{selected && (
				<div
					className="contents"
					data-full-panel={view === "canvas" ? undefined : ""}
				>
					<ServiceDetails service={selected} />
				</div>
			)}
			{dialog?.mode === "delete" && (
				<DeleteServiceDialog
					services={dialog.services}
					open
					onOpenChange={(open) => !open && setDialog(null)}
				/>
			)}
			{dialog && dialog.mode !== "delete" && (
				<RelocateServiceDialog
					mode={dialog.mode}
					services={dialog.services}
					open
					onOpenChange={(open) => !open && setDialog(null)}
				/>
			)}
			<AlertDialog
				open={!!confirm}
				onOpenChange={(open) => !open && setConfirm(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}{" "}
							{confirm?.services.length === 1
								? confirm.services[0]?.name
								: `${confirm?.services.length} services`}
							?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.action === "stop"
								? confirm.services.length === 1
									? "The service will stop serving traffic until it is started again."
									: "These services will stop serving traffic until they are started again."
								: confirm?.services.length === 1
									? "This starts a new deployment of the service."
									: "This starts a new deployment of each service."}
						</AlertDialogDescription>
						{confirm && confirm.services.length > 1 && (
							<ServiceChips services={confirm.services} />
						)}
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant={confirm?.action === "stop" ? "destructive" : "default"}
							onClick={() =>
								confirm && runAction(confirm.services, confirm.action)
							}
						>
							{confirm?.action === "stop" ? "Stop" : "Deploy"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
};
