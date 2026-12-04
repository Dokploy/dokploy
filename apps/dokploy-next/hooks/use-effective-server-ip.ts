import {
	isPublicRoutableIp,
	resolveEffectiveServerIp,
} from "@dokploy/server/utils/server-ip";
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

	const { data: webServerSettings, isLoading: isLoadingSettings } =
		api.settings.getWebServerSettings.useQuery(undefined, {
			enabled: shouldQueryLocal,
		});

	const storedIp = webServerSettings?.serverIp?.trim() || "";
	const autoSync = webServerSettings?.autoSyncServerIp ?? true;
	const shouldFetchPublicIp =
		shouldQueryLocal &&
		!isLoadingSettings &&
		webServerSettings !== null &&
		(!storedIp || (autoSync && isPublicRoutableIp(storedIp)));

	const { data: publicIp, isLoading: isLoadingPublicIp } =
		api.server.publicIp.useQuery(undefined, {
			enabled: shouldFetchPublicIp,
			staleTime: 60_000,
		});

	const ip = isRemote
		? remoteIp?.trim() || ""
		: resolveEffectiveServerIp({
				remoteIp,
				storedIp,
				publicIp,
				autoSync,
			});

	const isLoading =
		!enabled ||
		(shouldQueryLocal &&
			(isLoadingSettings ||
				(!storedIp && shouldFetchPublicIp && isLoadingPublicIp)));

	return {
		ip,
		isLoading,
	};
};
