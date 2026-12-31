import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, CreditCard, ServerIcon } from "lucide-react";
import {
	HangingSign,
	signActionClass,
} from "~/components/layouts/hanging-sign";
import { api } from "~/utils/api";

const Arrow = () => (
	<ArrowRight className="size-3.5 transition-transform group-hover/action:translate-x-0.5 motion-reduce:transition-none" />
);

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
			<HangingSign icon={CreditCard}>
				<span className="truncate">
					<span className="sm:hidden">No plan yet</span>
					<span className="max-sm:hidden">
						Choose a plan to start deploying
					</span>
				</span>
				{status.canManageBilling && (
					<button
						type="button"
						className={signActionClass}
						onClick={() =>
							navigate({ to: "/onboarding", search: { onboarding: "plan" } })
						}
					>
						Choose a plan
						<Arrow />
					</button>
				)}
			</HangingSign>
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
		<HangingSign icon={ServerIcon}>
			<span className="truncate">
				Connect a server
				<span className="max-sm:hidden"> to start deploying</span>
			</span>
			<button
				type="button"
				className={signActionClass}
				onClick={() =>
					navigate({ to: "/infrastructure", search: { addServer: true } })
				}
			>
				Add a server
				<Arrow />
			</button>
		</HangingSign>
	);
};
