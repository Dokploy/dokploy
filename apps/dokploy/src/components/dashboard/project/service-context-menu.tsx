import { Ban, Eye, Play, Rocket, Trash2, Variable } from "lucide-react";
import {
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
} from "~/components/ui/context-menu";
import { api } from "~/utils/api";
import type { NodeAction } from "./use-node-actions";

interface Props {
	name: string;
	canDeploy: boolean;
	onOpen: (tab?: string) => void;
	onAction: (action: NodeAction) => void;
}

export const ServiceContextMenu = ({
	name,
	canDeploy,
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
