import { useNavigate } from "@tanstack/react-router";
import { ServerIcon } from "lucide-react";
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
		<div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-v2-line bg-v2-surface px-4 py-2 text-[13px] text-v2-muted">
			<span className="flex items-center gap-2">
				<ServerIcon className="size-3.5 shrink-0" />
				Connect a server to start deploying.
			</span>
			<button
				type="button"
				className="font-medium text-v2-text hover:underline"
				onClick={() =>
					navigate({ to: "/onboarding", search: { onboarding: "path" } })
				}
			>
				Add a server →
			</button>
		</div>
	);
};
