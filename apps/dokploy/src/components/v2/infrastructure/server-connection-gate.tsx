import type { ReactNode } from "react";
import {
	ErrorState,
	LoadingState,
} from "~/components/dashboard/settings/servers/security/section-header";
import { api } from "~/utils/api";

export const ServerConnectionGate = ({
	serverId,
	children,
}: {
	serverId?: string;
	children: ReactNode;
}) => {
	const { error, isPending, isFetching, refetch } =
		api.server.checkConnection.useQuery(
			{ serverId: serverId ?? "" },
			{ enabled: !!serverId, retry: false, staleTime: 60_000 },
		);

	if (!serverId) return children;
	if (isPending) return <LoadingState label="Connecting to the server" />;
	if (error) {
		return (
			<div className="rounded-lg border border-v2-line-2">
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
