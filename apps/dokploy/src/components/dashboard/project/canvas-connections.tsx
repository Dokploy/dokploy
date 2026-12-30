import { memo } from "react";
import { cn } from "~/lib/utils";
import type { ConnectionLine } from "./canvas-layout";
import type { CanvasService } from "./services";

const ARROW = {
	d: "M -7.5 -5 L -1.5 0 L -7.5 5",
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
				className="pointer-events-none absolute top-0 left-0 size-px animate-in overflow-visible fade-in-0 duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none"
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
							<path
								{...ARROW}
								transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`}
							/>
						</g>
					);
				})}
			</svg>
		);
	},
);
