import { useState } from "react";
import {
	DeploymentStatusPill,
	StackedLogsPanel,
} from "~/components/dashboard/application/deployments/show-deployment";
import {
	type LogLine,
	parseLogs,
} from "~/components/dashboard/docker/logs/utils";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";

type DatabaseType =
	| "postgres"
	| "mysql"
	| "mariadb"
	| "mongo"
	| "redis"
	| "libsql";

export const isDatabaseType = (type: string): type is DatabaseType =>
	["postgres", "mysql", "mariadb", "mongo", "redis", "libsql"].includes(type);

export const DatabaseDeploy = ({
	id,
	type,
	name,
}: {
	id: string;
	type: DatabaseType;
	name: string;
}) => {
	const utils = api.useUtils();
	const [deploying, setDeploying] = useState(false);
	const [open, setOpen] = useState(false);
	const [logs, setLogs] = useState<LogLine[]>([]);
	const [failed, setFailed] = useState(false);

	const handlers = {
		onData(log: string) {
			// The first line, sent right after the server marks the service as running.
			if (log.startsWith("Starting ")) utils.environment.one.invalidate();
			if (log.startsWith("Error:")) {
				setDeploying(false);
				setFailed(true);
			}
			if (log === "Deployment completed successfully!") {
				setDeploying(false);
				utils.environment.one.invalidate();
			}
			setLogs((prev) => [...prev, ...parseLogs(log)]);
		},
		onError(error: { message: string }) {
			setDeploying(false);
			setFailed(true);
			setLogs((prev) => [...prev, ...parseLogs(error.message)]);
		},
	};
	// Hooks can't be picked dynamically, so every type subscribes but only the matching one is enabled.
	api.postgres.deployWithLogs.useSubscription(
		{ postgresId: id },
		{ enabled: deploying && type === "postgres", ...handlers },
	);
	api.mysql.deployWithLogs.useSubscription(
		{ mysqlId: id },
		{ enabled: deploying && type === "mysql", ...handlers },
	);
	api.mariadb.deployWithLogs.useSubscription(
		{ mariadbId: id },
		{ enabled: deploying && type === "mariadb", ...handlers },
	);
	api.mongo.deployWithLogs.useSubscription(
		{ mongoId: id },
		{ enabled: deploying && type === "mongo", ...handlers },
	);
	api.redis.deployWithLogs.useSubscription(
		{ redisId: id },
		{ enabled: deploying && type === "redis", ...handlers },
	);
	api.libsql.deployWithLogs.useSubscription(
		{ libsqlId: id },
		{ enabled: deploying && type === "libsql", ...handlers },
	);

	return (
		<>
			<DialogAction
				title={`Deploy ${name}?`}
				description="This starts a new deployment of the service."
				onClick={async () => {
					setLogs([]);
					setFailed(false);
					setDeploying(true);
					setOpen(true);
					await utils.environment.one.invalidate();
				}}
			>
				<Button
					size="sm"
					className="h-8 px-4 font-semibold"
					isLoading={deploying}
				>
					Deploy
				</Button>
			</DialogAction>
			{open && (
				<StackedLogsPanel
					title={`Deploying ${name}`}
					status={
						<DeploymentStatusPill
							status={deploying ? "running" : failed ? "error" : "done"}
						/>
					}
					logs={logs}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	);
};
