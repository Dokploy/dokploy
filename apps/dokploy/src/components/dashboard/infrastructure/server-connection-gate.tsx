import type { ReactNode } from "react";
import {
	ConnectingState,
	ErrorState,
} from "~/components/dashboard/settings/servers/security/section-header";
import { api } from "~/utils/api";

export const ServerConnectionGate = ({
	serverId,
	children,
}: {
	serverId?: string;
	children: ReactNode;
}) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	// checkConnection needs server.read, which roles with only docker.read or
	// traefikFiles.read lack; those sections then report their own errors.
	const canCheck = !!serverId && !!permissions?.server.read;
	const { error, isPending, isFetching, refetch } =
		api.server.checkConnection.useQuery(
			{ serverId: serverId ?? "" },
			{ enabled: canCheck, retry: false, staleTime: 60_000 },
		);

	if (!canCheck) return children;
	if (isPending) return <ConnectingState label="Connecting to the server" />;
	if (error) {
		return (
			<div className="rounded-lg border border-border">
				<ErrorState
					message={error.message}
					onRetry={() => refetch()}
					isRetrying={isFetching}
				/>
			</div>
		);
	}
	return children;
};
