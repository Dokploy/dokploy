import { resolveEffectiveServerIp } from "@dokploy/server/utils/server-ip";
import { api } from "@/utils/api";

interface UseEffectiveServerIpOptions {
	remoteIp?: string | null;
	isRemote?: boolean;
	enabled?: boolean;
}

export const useEffectiveServerIp = ({
	remoteIp,
	isRemote = false,
	enabled = true,
}: UseEffectiveServerIpOptions = {}) => {
	const shouldQueryLocal = enabled && !isRemote && !remoteIp;

	const { data: storedIp, isLoading: isLoadingStoredIp } =
		api.settings.getIp.useQuery(undefined, {
			enabled: shouldQueryLocal,
		});

	const { data: publicIp, isLoading: isLoadingPublicIp } =
		api.server.publicIp.useQuery(undefined, {
			enabled: shouldQueryLocal,
			staleTime: 60_000,
		});

	const ip = isRemote
		? remoteIp?.trim() || ""
		: resolveEffectiveServerIp({
				remoteIp,
				storedIp,
				publicIp,
			});

	const isLoading =
		!enabled ||
		(shouldQueryLocal &&
			(isLoadingStoredIp || (!storedIp?.trim() && isLoadingPublicIp)));

	return {
		ip,
		isLoading,
	};
};
