import { memo } from "react";
import { cn } from "~/lib/utils";
import { type Connection, connectionPath, type Point } from "./canvas-layout";
import type { CanvasService } from "./services";

interface Props {
	connections: Connection[];
	services: CanvasService[];
	positions: Record<string, Point>;
	activeId?: string;
}

export const CanvasConnections = memo(
	({ connections, services, positions, activeId }: Props) => {
		const isRunning = (id: string) =>
			services.find((service) => service.id === id)?.status === "done";

		return (
			<svg
				aria-hidden
				className="pointer-events-none absolute top-0 left-0 size-px overflow-visible"
			>
				{connections.map(({ source, target }) => {
					const from = positions[source];
					const to = positions[target];
					if (!from || !to) return null;
					const path = connectionPath(from, to);
					const live = isRunning(source) && isRunning(target);
					const active = source === activeId || target === activeId;
					return (
						<g
							key={`${source}-${target}`}
							className={cn(
								"transition-colors",
								active ? "text-foreground" : "text-muted-foreground/50",
							)}
						>
							<path
								d={path}
								fill="none"
								stroke="currentColor"
								strokeWidth={1.5}
								strokeDasharray={live ? undefined : "5 5"}
							/>
							{live && (
								<circle r={3} className="fill-foreground motion-reduce:hidden">
									<animateMotion
										dur="2.6s"
										repeatCount="indefinite"
										path={path}
									/>
								</circle>
							)}
						</g>
					);
				})}
			</svg>
		);
	},
);
