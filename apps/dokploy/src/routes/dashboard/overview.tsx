import {
	type ApplicationRuntimeFilter,
	parseApplicationRuntimeFilter,
} from "@dokploy/server/services/application-runtime-summary";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { ShowOverviewBackups } from "~/components/dashboard/overview/show-overview-backups";
import { ShowOverviewDeployments } from "~/components/dashboard/overview/show-overview-deployments";
import { ShowOverviewDomains } from "~/components/dashboard/overview/show-overview-domains";
import { ShowOverviewServices } from "~/components/dashboard/overview/show-overview-services";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";

const DEFAULT_TAB = "services";

export const Route = createFileRoute("/dashboard/overview")({
	validateSearch: (
		search: Record<string, unknown>,
	): {
		tab?: string;
		subtab?: string;
		replicaStatus?: ApplicationRuntimeFilter;
	} => ({
		tab: typeof search.tab === "string" ? search.tab : undefined,
		subtab: typeof search.subtab === "string" ? search.subtab : undefined,
		replicaStatus: parseApplicationRuntimeFilter(search.replicaStatus),
	}),
	beforeLoad: async ({ context }) => {
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (permissions && !permissions.service.read) {
			throw redirect({ to: "/" });
		}
	},
	component: Overview,
});

function Overview() {
	const { tab: queryTab = DEFAULT_TAB, replicaStatus } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canSeeBackups =
		!!permissions?.backup.read && !!permissions?.volumeBackup.read;
	const canSeeDomains = !!permissions?.domain.read;
	const canSeeDeployments = !!permissions?.deployment.read;

	const activeTab =
		(queryTab === "backups" && !canSeeBackups) ||
		(queryTab === "domains" && !canSeeDomains) ||
		(queryTab === "deployments" && !canSeeDeployments)
			? DEFAULT_TAB
			: queryTab;

	const setTab = (value: string) => {
		navigate({
			search: ({ tab: _current, subtab: _subtab, ...prev }) =>
				value === DEFAULT_TAB ? prev : { ...prev, tab: value },
			replace: true,
		});
	};

	return (
		<Tabs value={activeTab} onValueChange={setTab}>
			<TabsList>
				<TabsTrigger value="services">Services</TabsTrigger>
				{canSeeBackups && <TabsTrigger value="backups">Backups</TabsTrigger>}
				{canSeeDomains && <TabsTrigger value="domains">Domains</TabsTrigger>}
				{canSeeDeployments && (
					<TabsTrigger value="deployments">Deployments</TabsTrigger>
				)}
			</TabsList>
			<TabsContent value="services">
				<ShowOverviewServices
					replicaStatus={replicaStatus}
					onReplicaStatusChange={(replicaStatus) =>
						navigate({
							search: (prev) => ({ ...prev, replicaStatus }),
							replace: true,
						})
					}
				/>
			</TabsContent>
			{canSeeBackups && (
				<TabsContent value="backups">
					<ShowOverviewBackups />
				</TabsContent>
			)}
			{canSeeDomains && (
				<TabsContent value="domains">
					<ShowOverviewDomains />
				</TabsContent>
			)}
			{canSeeDeployments && (
				<TabsContent value="deployments">
					<ShowOverviewDeployments />
				</TabsContent>
			)}
		</Tabs>
	);
}
