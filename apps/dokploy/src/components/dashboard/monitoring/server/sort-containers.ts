import type { RouterOutputs } from "~/utils/api";

type Container =
	RouterOutputs["server"]["getAgentLatestContainers"]["containers"][number];

const HEALTH_ORDER = ["unhealthy", "starting", "healthy", ""];

const byName = (a: Container, b: Container) => a.name.localeCompare(b.name);

const COMPARE: Record<string, (a: Container, b: Container) => number> = {
	name: byName,
	cpu: (a, b) => a.cpu - b.cpu,
	memory: (a, b) => a.memUsed - b.memUsed,
	net: (a, b) => a.netRx + a.netTx - (b.netRx + b.netTx),
	health: (a, b) =>
		HEALTH_ORDER.indexOf(a.health ?? "") - HEALTH_ORDER.indexOf(b.health ?? ""),
	image: (a, b) => a.image.localeCompare(b.image),
	status: (a, b) => a.state.localeCompare(b.state),
};

export const sortContainers = (containers: Container[], sort: string) => {
	const [column = "", direction] = sort.split("-");
	const compare = COMPARE[column] ?? byName;
	const sign = direction === "desc" ? -1 : 1;
	return [...containers].sort((a, b) => sign * compare(a, b) || byName(a, b));
};
