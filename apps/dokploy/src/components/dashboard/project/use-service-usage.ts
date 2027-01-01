import { useMemo } from "react";
import { api } from "~/utils/api";

const VOLUME_SIZES_REFRESH_MS = 10 * 60_000;

export interface ServiceUsage {
	/** Percent of one CPU core, so it can pass 100. */
	cpu?: number;
	memUsed?: number;
	/** Bytes in all Docker volumes of the service. */
	volumeSize?: number;
	volumeCount?: number;
}

/** CPU, memory and volume sizes per service id, for people who can see monitoring. */
export const useServiceUsage = (environmentId: string) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const enabled = !!environmentId && !!permissions?.monitoring.read;
	const { data: usage, isLoading } = api.environment.usage.useQuery(
		{ environmentId },
		{ enabled, refetchInterval: 60_000 },
	);
	const { data: volumes } = api.environment.volumeSizes.useQuery(
		{ environmentId },
		{
			enabled,
			staleTime: VOLUME_SIZES_REFRESH_MS,
			refetchInterval: VOLUME_SIZES_REFRESH_MS,
			refetchOnWindowFocus: false,
			// Measuring volumes can take a while, and a batch answers only once all of it is done.
			trpc: { context: { skipBatch: true } },
		},
	);

	const byService = useMemo(() => {
		const result = new Map<string, ServiceUsage>();
		for (const { id, cpu, memUsed } of usage ?? []) {
			result.set(id, { cpu, memUsed });
		}
		for (const { id, size, count } of volumes ?? []) {
			result.set(id, {
				...result.get(id),
				volumeSize: size,
				volumeCount: count,
			});
		}
		return result;
	}, [usage, volumes]);

	return { usage: byService, canSeeUsage: enabled, loadingUsage: isLoading };
};
