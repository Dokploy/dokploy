import {
	Ban,
	Eye,
	Play,
	Rocket,
	SquareCheck,
	Trash2,
	Variable,
} from "lucide-react";
import {
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuShortcut,
} from "~/components/ui/context-menu";
import { api } from "~/utils/api";
import type { NodeAction } from "./use-node-actions";

interface Props {
	name: string;
	canDeploy: boolean;
	checked?: boolean;
	/** Leaves out the select item when missing. */
	onToggleChecked?: () => void;
	onOpen: (tab?: string) => void;
	onAction: (action: NodeAction) => void;
}

export const ServiceContextMenu = ({
	name,
	canDeploy,
	checked,
	onToggleChecked,
	onOpen,
	onAction,
}: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();

	return (
		<ContextMenuContent className="w-56">
			<ContextMenuLabel className="app-label">{name}</ContextMenuLabel>
			<ContextMenuSeparator />
			{canDeploy && (
				<ContextMenuItem onSelect={() => onAction("deploy")}>
					<Rocket className="text-muted-foreground" />
					Deploy
				</ContextMenuItem>
			)}
			{canDeploy && (
				<ContextMenuItem onSelect={() => onAction("start")}>
					<Play className="text-muted-foreground" />
					Start
				</ContextMenuItem>
			)}
			{permissions?.logs.read && (
				<ContextMenuItem onSelect={() => onOpen("logs")}>
					<Eye className="text-muted-foreground" />
					View logs
				</ContextMenuItem>
			)}
			{permissions?.envVars.read && (
				<ContextMenuItem onSelect={() => onOpen("environment")}>
					<Variable className="text-muted-foreground" />
					Variables
				</ContextMenuItem>
			)}
			<ContextMenuItem onSelect={() => onOpen("general")}>
				<Eye className="text-muted-foreground" />
				Open
			</ContextMenuItem>
			{onToggleChecked && (
				<ContextMenuItem onSelect={onToggleChecked}>
					<SquareCheck className="text-muted-foreground" />
					{checked ? "Deselect" : "Select"}
					<ContextMenuShortcut className="tracking-normal">
						⇧ Click
					</ContextMenuShortcut>
				</ContextMenuItem>
			)}
			{(canDeploy || permissions?.service.delete) && <ContextMenuSeparator />}
			{canDeploy && (
				<ContextMenuItem
					variant="destructive"
					onSelect={() => onAction("stop")}
				>
					<Ban />
					Stop
				</ContextMenuItem>
			)}
			{permissions?.service.delete && (
				<ContextMenuItem
					variant="destructive"
					onSelect={() => onAction("delete")}
				>
					<Trash2 />
					Delete
				</ContextMenuItem>
			)}
		</ContextMenuContent>
	);
};
