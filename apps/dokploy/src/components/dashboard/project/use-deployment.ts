import { getRouteApi, useRouter } from "@tanstack/react-router";

declare module "@tanstack/react-router" {
	interface HistoryState {
		openedFromDeployments?: boolean;
	}
}

const route = getRouteApi("/_app/project/$projectId");

export const useDeployment = () => {
	const { deployment } = route.useSearch();
	const navigate = route.useNavigate();
	const router = useRouter();

	const setDeployment = (id?: string) => {
		// Direct links have no deployment list to go back to.
		if (!id && router.state.location.state.openedFromDeployments) {
			router.history.back();
			return;
		}
		return navigate({
			search: (prev) => ({ ...prev, deployment: id }),
			state: id ? { openedFromDeployments: true } : {},
			replace: !id,
			resetScroll: false,
		});
	};

	return { deployment, setDeployment };
};
