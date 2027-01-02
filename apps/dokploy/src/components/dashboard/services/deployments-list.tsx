import { ShowQueueTable } from "~/components/dashboard/deployments/show-queue-table";
import { DeploymentsTable } from "~/components/dashboard/projects/recent-deployments";
import { ListLoader } from "~/components/shared/list-states";
import { api } from "~/utils/api";
import { ListFilters } from "./list-filters";
import type { ListProps } from "./services-page";

const STATUSES = [
	{ value: "running", label: "Building" },
	{ value: "error", label: "Failed" },
];

export const DeploymentsList = ({ search, onSearchChange }: ListProps) => {
	const {
		data: deployments,
		isPending,
		error,
	} = api.deployment.allCentralized.useQuery(undefined, {
		refetchInterval: 10000,
	});

	if (isPending) return <ListLoader rows={6} />;
	if (error) {
		return <p className="text-sm text-destructive">{error.message}</p>;
	}

	const term = search.q?.trim().toLowerCase() ?? "";
	const matching = deployments.filter((deployment) => {
		const service = deployment.application ?? deployment.compose;
		return [
			service?.name,
			service?.environment.project.name,
			deployment.title,
		].some((value) => value?.toLowerCase().includes(term));
	});

	return (
		<>
			<ListFilters
				search={search}
				onSearchChange={onSearchChange}
				placeholder="Search deployments"
				statuses={[
					{ label: "All", count: matching.length },
					...STATUSES.map((status) => ({
						...status,
						count: matching.filter((d) => d.status === status.value).length,
					})),
					{ value: "queue", label: "Queue" },
				]}
			/>
			{search.status === "queue" ? (
				<ShowQueueTable search={search.q} />
			) : (
				<DeploymentsTable
					deployments={matching.filter(
						(d) => !search.status || d.status === search.status,
					)}
					empty={
						deployments.length ? "No deployments match." : "No deployments yet."
					}
				/>
			)}
		</>
	);
};
