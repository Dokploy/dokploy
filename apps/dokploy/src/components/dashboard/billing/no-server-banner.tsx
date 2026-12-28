import { useNavigate } from "@tanstack/react-router";
import { CreditCard, ServerIcon } from "lucide-react";
import { api } from "~/utils/api";

export const NoServerBanner = () => {
	const navigate = useNavigate();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreateServers = !!permissions?.server.create;
	const { data: status } = api.project.onboardingStatus.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery(undefined, {
		enabled: canCreateServers,
	});

	if (status?.planSkipped) {
		return (
			<div
				data-banner
				className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mx-4 rounded-lg border border-border bg-card px-4 py-2 text-[14px] text-muted-foreground"
			>
				<span className="flex items-center gap-2">
					<CreditCard className="size-3.5 shrink-0" />
					Choose a plan to start deploying.
				</span>
				{status.canManageBilling && (
					<button
						type="button"
						className="font-medium text-foreground hover:underline"
						onClick={() =>
							navigate({ to: "/onboarding", search: { onboarding: "plan" } })
						}
					>
						Choose a plan →
					</button>
				)}
			</div>
		);
	}

	if (
		!canCreateServers ||
		!status ||
		status.requiresPlan ||
		servers?.length !== 0
	) {
		return null;
	}

	return (
		<div
			data-banner
			className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mx-4 rounded-lg border border-border bg-card px-4 py-2 text-[14px] text-muted-foreground"
		>
			<span className="flex items-center gap-2">
				<ServerIcon className="size-3.5 shrink-0" />
				Connect a server to start deploying.
			</span>
			<button
				type="button"
				className="font-medium text-foreground hover:underline"
				onClick={() =>
					navigate({ to: "/infrastructure", search: { addServer: true } })
				}
			>
				Add a server →
			</button>
		</div>
	);
};
