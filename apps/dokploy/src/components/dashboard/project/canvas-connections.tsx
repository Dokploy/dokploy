import { useMemo } from "react";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { type Box, type Point, routeLinks } from "./canvas-layout";
import type { CanvasService } from "./services";

const REFRESH_INTERVAL = 15_000;

export type ServiceConnection =
	RouterOutputs["environment"]["connections"][number];
export type ServiceReplicas = RouterOutputs["environment"]["replicas"][number];

const NO_CONNECTIONS: ServiceConnection[] = [];

export const useConnections = (environmentId: string, enabled = true) => {
	const { data } = api.environment.connections.useQuery(
		{ environmentId },
		{ enabled: enabled && !!environmentId, refetchInterval: REFRESH_INTERVAL },
	);
	return data ?? NO_CONNECTIONS;
};

export const useReplicas = (environmentId: string) => {
	const { data } = api.environment.replicas.useQuery(
		{ environmentId },
		{ enabled: !!environmentId, refetchInterval: REFRESH_INTERVAL },
	);
	return useMemo(
		() => new Map(data?.map((replicas) => [replicas.serviceId, replicas])),
		[data],
	);
};

/** A running service that points to one that is stopped or failed. */
const isBroken = (from?: CanvasService, to?: CanvasService) =>
	from?.status === "done" && (to?.status === "idle" || to?.status === "error");

const contains = (box: Box, { x, y }: Point) =>
	x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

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
	const lines = routeLinks(connections, boxes).map((route) => {
		const { from, to, keys } = route.link;
		const focused = from === focusedId || to === focusedId;
		const broken = isBroken(byId.get(from), byId.get(to));
		return {
			...route,
			id: `${from}:${to}`,
			broken,
			focused,
			label:
				keys.length > 1 ? `${keys[0]} +${keys.length - 1}` : (keys[0] ?? ""),
			showLabel:
				(focused || (broken && !focusedId)) &&
				!cards.some((card) => contains(card, route.middle)),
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
				.filter((line) => line.showLabel && line.label)
				.map((line) => (
					<span
						key={line.id}
						className={cn(
							"absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-md border bg-background px-1.5 py-0.5 text-[11px] whitespace-nowrap",
							line.broken
								? "border-destructive/40 text-destructive"
								: "border-input text-foreground",
						)}
						style={{ left: line.middle.x, top: line.middle.y }}
					>
						{line.label}
					</span>
				))}
		</>
	);
};
