import type { CanvasService } from "./services";

interface Connection {
	from: string;
	to: string;
	keys: string[];
}

// An error status is not enough: a failed deployment leaves the previous one running.
export const isBroken = (
	from: Pick<CanvasService, "status"> | undefined,
	to: Pick<CanvasService, "status"> | undefined,
) => from?.status === "done" && to?.status === "idle";

export const getDependents = <T extends Pick<CanvasService, "id">>(
	serviceId: string,
	connections: Connection[],
	services: T[],
) =>
	connections.flatMap(({ from, to, keys }) => {
		const service = services.find((s) => s.id === from);
		return to === serviceId && service ? [{ service, keys }] : [];
	});
