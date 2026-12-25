import { useMemo } from "react";
import { cn } from "~/lib/utils";
import { type Box, contains, routeLinks } from "./canvas-layout";
import { isBroken } from "./connections";
import type { CanvasService } from "./services";
import type { ServiceConnection } from "./use-environment-graph";

interface Props {
	connections: ServiceConnection[];
	services: CanvasService[];
	boxes: Map<string, Box>;
	focusedId?: string;
}

export const CanvasConnections = ({
	connections,
	services,
	boxes,
	focusedId,
}: Props) => {
	const byId = new Map(services.map((service) => [service.id, service]));
	const cards = [...boxes.values()];
	const routes = useMemo(
		() => routeLinks(connections, boxes),
		[connections, boxes],
	);
	const lines = routes.map((route) => {
		const { from, to, keys } = route.link;
		const focused = from === focusedId || to === focusedId;
		const broken = isBroken(byId.get(from), byId.get(to));
		return {
			...route,
			id: `${from}:${to}`,
			broken,
			focused,
			text: keys.length > 1 ? `${keys[0]} +${keys.length - 1}` : keys[0],
			showLabel:
				(focused || (broken && !focusedId)) &&
				!cards.some((card) => contains(card, route.label)),
			className: cn(
				"transition-opacity duration-150 motion-reduce:transition-none",
				broken
					? "text-destructive"
					: focused
						? "text-foreground"
						: "text-muted-foreground/60",
				focusedId && !focused && "opacity-25",
			),
		};
	});

	return (
		<>
			<svg
				aria-hidden
				className="absolute top-0 left-0 size-px overflow-visible"
				fill="none"
			>
				{lines.map((line) => (
					<g key={line.id} className={line.className}>
						<path
							d={line.path}
							stroke="currentColor"
							strokeWidth={line.focused ? 1.75 : 1.25}
							strokeDasharray={line.broken ? "5 5" : undefined}
						/>
						<path d={line.arrow} fill="currentColor" />
					</g>
				))}
			</svg>
			{lines
				.filter((line) => line.showLabel)
				.map((line) => (
					<span
						key={line.id}
						aria-hidden
						className={cn(
							"absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-md border bg-background px-1.5 py-0.5 text-[11px] whitespace-nowrap",
							line.broken
								? "border-destructive/40 text-destructive"
								: "border-input text-foreground",
						)}
						style={{ left: line.label.x, top: line.label.y }}
					>
						{line.text}
					</span>
				))}
		</>
	);
};
