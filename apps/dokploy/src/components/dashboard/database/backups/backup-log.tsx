import { useNavigate, useSearch } from "@tanstack/react-router";
import { formatDuration } from "~/components/dashboard/projects/recent-deployments";
import { api } from "~/utils/api";
import { DeploymentDrawer } from "../../application/deployments/show-deployment";

interface Props {
	type: "backup" | "volumeBackup";
	serverId?: string;
}

export const BackupLog = ({ type, serverId }: Props) => {
	const { backup = "", deployment } = useSearch({ strict: false });
	const navigate = useNavigate();
	const { data: runs } = api.deployment.allByType.useQuery(
		{ id: backup, type },
		{
			enabled: !!backup && !!deployment,
			refetchInterval: (query) => (query.state.error ? false : 5000),
		},
	);
	const run = runs?.find(({ deploymentId }) => deploymentId === deployment);
	if (!run) return null;

	return (
		<DeploymentDrawer
			key={run.deploymentId}
			deployment={run}
			serverId={serverId}
			duration={
				run.finishedAt ? formatDuration(run.startedAt, run.finishedAt) : null
			}
			onClose={() =>
				navigate({
					to: ".",
					search: (prev) => ({
						...prev,
						backup: undefined,
						deployment: undefined,
					}),
					replace: true,
				})
			}
		/>
	);
};
