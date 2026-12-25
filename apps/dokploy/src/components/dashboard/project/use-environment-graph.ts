import { useMemo } from "react";
import { api, type RouterOutputs } from "~/utils/api";

const REFRESH_INTERVAL = 15_000;

export type ServiceConnection =
	RouterOutputs["environment"]["connections"][number];
export type ReplicaSummary = RouterOutputs["environment"]["replicas"][number];

const NO_CONNECTIONS: ServiceConnection[] = [];

export const useConnections = (environmentId: string) => {
	const { data, isLoading } = api.environment.connections.useQuery(
		{ environmentId },
		{ enabled: !!environmentId, refetchInterval: REFRESH_INTERVAL },
	);
	return { connections: data ?? NO_CONNECTIONS, isLoading };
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
