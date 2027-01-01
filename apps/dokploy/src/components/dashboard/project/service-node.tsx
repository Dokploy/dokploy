import { ContextMenu, ContextMenuTrigger } from "~/components/ui/context-menu";
import { cn } from "~/lib/utils";
import { NODE_WIDTH, type Side } from "./canvas-layout";
import {
	ServiceCardBody,
	type ServiceCardBodyProps,
} from "./service-card-body";
import { ServiceContextMenu } from "./service-context-menu";
import type { NodeAction } from "./use-node-actions";

interface Props extends Omit<ServiceCardBodyProps, "note"> {
	/** Part of a multiple selection, unlike `selected`, which is the open service. */
	checked: boolean;
	onToggleChecked?: () => void;
	canDeploy: boolean;
	/** Names of the services this one connects to. */
	uses: string[];
	/** Where lines attach, as "side:position" separated by spaces. */
	ports: string;
	onAction: (action: NodeAction) => void;
}

export const ServiceNode = ({
	checked,
	onToggleChecked,
	canDeploy,
	uses,
	ports,
	onAction,
	...card
}: Props) => (
	<ContextMenu>
		<ContextMenuTrigger asChild>
			<div
				style={{ width: NODE_WIDTH }}
				className={cn(
					"relative animate-in fade-in-0 zoom-in-94 duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none",
					checked &&
						"rounded-xl ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
				)}
			>
				<ServiceCardBody
					{...card}
					note={
						[
							checked && ", selected",
							uses.length > 0 && `, uses ${uses.join(", ")}`,
						]
							.filter(Boolean)
							.join("") || undefined
					}
				/>
				{ports
					.split(" ")
					.filter(Boolean)
					.map((port) => (
						<Handle key={port} port={port} />
					))}
			</div>
		</ContextMenuTrigger>
		<ServiceContextMenu
			name={card.service.name}
			canDeploy={canDeploy}
			checked={checked}
			onToggleChecked={onToggleChecked}
			onOpen={card.onOpen}
			onAction={onAction}
		/>
	</ContextMenu>
);

const HANDLE_POSITION: Record<Side, string> = {
	left: "-left-[5px] -translate-y-1/2",
	right: "-right-[5px] -translate-y-1/2",
	top: "-top-[5px] -translate-x-1/2",
	bottom: "-bottom-[5px] -translate-x-1/2",
};

const Handle = ({ port }: { port: string }) => {
	const [side, at] = port.split(":") as [Side, string];
	return (
		<span
			aria-hidden
			style={{
				[side === "left" || side === "right" ? "top" : "left"]: Number(at),
			}}
			className={cn(
				"pointer-events-none absolute size-2.5 rounded-full border-2 border-card bg-muted-foreground",
				HANDLE_POSITION[side],
			)}
		/>
	);
};
