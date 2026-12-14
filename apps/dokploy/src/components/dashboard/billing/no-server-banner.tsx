import { useNavigate } from "@tanstack/react-router";
import { ServerIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

export const NoServerBanner = () => {
	const navigate = useNavigate();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreateServers = !!permissions?.server.create;
	const { data: status } = api.project.onboardingStatus.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery(undefined, {
		enabled: canCreateServers,
	});

	if (
		!canCreateServers ||
		!status ||
		status.requiresPlan ||
		servers?.length !== 0
	) {
		return null;
	}

	return (
		<div className="sticky top-0 z-20 mx-4 mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-lg border border-primary/20 bg-primary/10 px-4 py-2 text-sm">
			<span className="flex items-center gap-2">
				<ServerIcon className="h-4 w-4 text-primary shrink-0" />
				Connect a server to start deploying your apps.
			</span>
			<Button
				size="sm"
				className="h-7"
				onClick={() =>
					navigate({ to: "/dashboard/home", search: { onboarding: "path" } })
				}
			>
				Add a server
			</Button>
		</div>
	);
};
