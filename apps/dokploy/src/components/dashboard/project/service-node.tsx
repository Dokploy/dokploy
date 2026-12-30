import { motion } from "motion/react";
import { ContextMenu, ContextMenuTrigger } from "~/components/ui/context-menu";
import { EASE_OUT } from "~/lib/motion";
import { cn } from "~/lib/utils";
import { NODE_WIDTH, type Side } from "./canvas-layout";
import {
	ServiceCardBody,
	type ServiceCardBodyProps,
} from "./service-card-body";
import { ServiceContextMenu } from "./service-context-menu";
import type { NodeAction } from "./use-node-actions";

interface Props extends Omit<ServiceCardBodyProps, "note"> {
	canDeploy: boolean;
	/** Names of the services this one connects to. */
	uses: string[];
	/** Where lines attach, as "side:position" separated by spaces. */
	ports: string;
	onAction: (action: NodeAction) => void;
}

export const ServiceNode = ({
	canDeploy,
	uses,
	ports,
	onAction,
	...card
}: Props) => (
	<ContextMenu>
		<ContextMenuTrigger asChild>
			<motion.div
				initial={{ opacity: 0, scale: 0.94 }}
				animate={{ opacity: 1, scale: 1 }}
				transition={{ duration: 0.4, ease: EASE_OUT }}
				style={{ width: NODE_WIDTH }}
				className="relative"
			>
				<ServiceCardBody
					{...card}
					note={uses.length > 0 ? `, uses ${uses.join(", ")}` : undefined}
				/>
				{ports
					.split(" ")
					.filter(Boolean)
					.map((port) => (
						<Handle key={port} port={port} />
					))}
			</motion.div>
		</ContextMenuTrigger>
		<ServiceContextMenu
			name={card.service.name}
			canDeploy={canDeploy}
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
