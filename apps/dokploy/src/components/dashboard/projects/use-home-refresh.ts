import { api } from "~/utils/api";

/** How often Home reloads its data. Slower on Cloud, where many people have it open at once. */
export const useHomeRefresh = () => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	return isCloud ? 30_000 : 10_000;
};
