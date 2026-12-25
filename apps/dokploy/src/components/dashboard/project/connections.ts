import type { CanvasService } from "./services";

interface Connection {
	from: string;
	to: string;
	keys: string[];
}

export const isBroken = (
	from: Pick<CanvasService, "status"> | undefined,
	to: Pick<CanvasService, "status"> | undefined,
) =>
	from?.status === "done" && (to?.status === "idle" || to?.status === "error");

export const getDependents = <T extends Pick<CanvasService, "id">>(
	serviceId: string,
	connections: Connection[],
	services: T[],
) =>
	connections.flatMap(({ from, to, keys }) => {
		const service = services.find((s) => s.id === from);
		return to === serviceId && service ? [{ service, keys }] : [];
	});
