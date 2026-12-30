/** "inactive" is a server switched off by its plan, which says nothing about whether it can be reached. */
export type ServerState = "reachable" | "unreachable" | "checking" | "inactive";

export const summarizeServers = (states: ServerState[]) => {
	const count = (state: ServerState) =>
		states.filter((s) => s === state).length;
	const reachable = count("reachable");
	const failing = count("unreachable") + count("inactive") > 0;
	const notReachable = (["unreachable", "inactive", "checking"] as const)
		.filter((state) => count(state) > 0)
		.map((state) => `${count(state)} ${state}`);

	const hint =
		states.length === 0
			? "No remote servers"
			: notReachable.join(", ") || "All reachable";
	return { reachable, failing, hint };
};
