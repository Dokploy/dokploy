import { getRouteApi } from "@tanstack/react-router";

const route = getRouteApi("/_app/project/$projectId");

export const useCloseService = () => {
	const navigate = route.useNavigate();
	return () =>
		navigate({
			search: (prev) => ({
				...prev,
				service: undefined,
				tab: undefined,
				deployment: undefined,
				backup: undefined,
			}),
		});
};
