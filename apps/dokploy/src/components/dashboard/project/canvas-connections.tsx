import { memo } from "react";
import { cn } from "~/lib/utils";
import type { ConnectionLine } from "./canvas-layout";
import type { CanvasService } from "./services";

const ARROW = {
	d: "M -4 -5 L 2 0 L -4 5",
	strokeWidth: 2,
	strokeLinecap: "round",
	strokeLinejoin: "round",
} as const;

interface Props {
	lines: ConnectionLine[];
	services: CanvasService[];
	activeId?: string;
}

export const CanvasConnections = memo(
	({ lines, services, activeId }: Props) => {
		const isRunning = (id: string) =>
			services.find((service) => service.id === id)?.status === "done";

		return (
			<svg
				aria-hidden
				className="pointer-events-none absolute top-0 left-0 size-px overflow-visible"
			>
				{lines.map(({ source, target, path, arrow }) => {
					const live = isRunning(source) && isRunning(target);
					// Two services that use each other share one line, as overlapping ones would look brighter or lose their dashes.
					const alreadyDrawn =
						source > target &&
						lines.some((l) => l.source === target && l.target === source);
					const active = source === activeId || target === activeId;
					return (
						<g
							key={`${source}-${target}`}
							className={cn(
								"transition-colors",
								active
									? "text-foreground"
									: live
										? "text-muted-foreground/70"
										: "text-muted-foreground/30",
							)}
							fill="none"
							stroke="currentColor"
							strokeWidth={1.5}
						>
							{!alreadyDrawn && (
								<path d={path} strokeDasharray={live ? undefined : "5 5"} />
							)}
							{live && (
								<path {...ARROW} className="motion-reduce:hidden">
									<animateMotion
										dur="2.6s"
										repeatCount="indefinite"
										rotate="auto"
										path={path}
									/>
								</path>
							)}
							<path
								{...ARROW}
								className={live ? "hidden motion-reduce:block" : undefined}
								transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`}
							/>
						</g>
					);
				})}
			</svg>
		);
	},
);
