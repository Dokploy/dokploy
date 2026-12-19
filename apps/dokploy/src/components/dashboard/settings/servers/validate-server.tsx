import { Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { BillingLink } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { StatusRow } from "./gpu-support";

interface Props {
	serverId: string;
}

export const ValidateServer = ({ serverId }: Props) => {
	const [isRefreshing, setIsRefreshing] = useState(false);
	const { data, refetch, error, isPending, isError } =
		api.server.validate.useQuery(
			{ serverId },
			{
				enabled: !!serverId,
			},
		);
	const { data: server } = api.server.one.useQuery(
		{ serverId },
		{
			enabled: !!serverId,
		},
	);
	const isBuildServer = server?.serverType === "build";
	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-2">
				<p className="text-xs text-muted-foreground">
					Checks that the {isBuildServer ? "build " : ""}server has everything
					Dokploy needs.
				</p>
				<Button
					variant="outline"
					size="xs"
					isLoading={isRefreshing}
					onClick={async () => {
						setIsRefreshing(true);
						await refetch();
						setIsRefreshing(false);
					}}
				>
					<RefreshCw className="size-3.5" />
					Refresh
				</Button>
			</div>
			{isPending ? (
				<div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
					<Loader2 className="size-4 animate-spin" />
					Checking the server
				</div>
			) : isError ? (
				<p className="app-error">
					{error.message}
					<BillingLink message={error.message} />
				</p>
			) : (
				<div className="grid gap-2.5 rounded-lg border border-border p-4">
					<StatusRow
						label="Docker Installed"
						isEnabled={data?.docker?.enabled}
						description={
							data?.docker?.enabled
								? `Installed: ${data?.docker?.version}`
								: undefined
						}
					/>
					{!isBuildServer && (
						<StatusRow
							label="RClone Installed"
							isEnabled={data?.rclone?.enabled}
							description={
								data?.rclone?.enabled
									? `Installed: ${data?.rclone?.version}`
									: undefined
							}
						/>
					)}
					<StatusRow
						label="Nixpacks Installed"
						isEnabled={data?.nixpacks?.enabled}
						description={
							data?.nixpacks?.enabled
								? `Installed: ${data?.nixpacks?.version}`
								: undefined
						}
					/>
					<StatusRow
						label="Buildpacks Installed"
						isEnabled={data?.buildpacks?.enabled}
						description={
							data?.buildpacks?.enabled
								? `Installed: ${data?.buildpacks?.version}`
								: undefined
						}
					/>
					<StatusRow
						label="Railpack Installed"
						isEnabled={data?.railpack?.enabled}
						description={
							data?.railpack?.enabled
								? `Installed: ${data?.railpack?.version}`
								: undefined
						}
					/>
					{!isBuildServer && (
						<>
							<StatusRow
								label="Docker Swarm Initialized"
								isEnabled={data?.isSwarmInstalled}
								description={
									data?.isSwarmInstalled ? "Initialized" : "Not Initialized"
								}
							/>
							<StatusRow
								label="Dokploy Network Created"
								isEnabled={data?.isDokployNetworkInstalled}
								description={
									data?.isDokployNetworkInstalled ? "Created" : "Not Created"
								}
							/>
							<StatusRow
								label="Traefik Installed"
								isEnabled={data?.traefik?.enabled}
								description={
									data?.traefik?.enabled
										? `Installed: ${data?.traefik?.version}`
										: undefined
								}
							/>
						</>
					)}
					<StatusRow
						label="Main Directory Created"
						isEnabled={data?.isMainDirectoryInstalled}
						description={
							data?.isMainDirectoryInstalled ? "Created" : "Not Created"
						}
					/>
					<StatusRow
						label="Privilege Mode"
						isEnabled={
							data?.privilegeMode === "root" || data?.privilegeMode === "sudo"
						}
						description={
							data?.privilegeMode === "root"
								? "Running as root"
								: data?.privilegeMode === "sudo"
									? "Running with sudo"
									: "No sudo access (required for non-root)"
						}
					/>
					<StatusRow
						label="Docker Group"
						isEnabled={data?.dockerGroupMember}
						description={
							data?.dockerGroupMember
								? "User is in docker group"
								: "User is not in docker group"
						}
					/>
				</div>
			)}
		</div>
	);
};
