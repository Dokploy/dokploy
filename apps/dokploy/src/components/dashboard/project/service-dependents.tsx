import { api } from "~/utils/api";
import { getDependents } from "./connections";
import { type CanvasService, getEnvironmentServices } from "./services";
import { useConnections } from "./use-environment-graph";

/** Warns about the services that lose a connection when this one goes away. */
export const ServiceDependents = ({ service }: { service: CanvasService }) => {
	const { environmentId } = service;
	const { connections, isLoading } = useConnections(environmentId);
	const { data: environment } = api.environment.one.useQuery({ environmentId });
	const dependents = getDependents(
		service.id,
		connections,
		getEnvironmentServices(environment),
	);

	if (isLoading) {
		return (
			<p className="text-sm text-muted-foreground">
				Checking which services connect to it…
			</p>
		);
	}
	if (dependents.length === 0) return null;

	return (
		<div className="grid gap-2 rounded-lg border border-input p-3 text-sm">
			<p className="font-medium">
				{dependents.length === 1
					? "1 service connects to it"
					: `${dependents.length} services connect to it`}
			</p>
			<ul className="grid max-h-40 gap-1.5 overflow-y-auto">
				{dependents.map((dependent) => (
					<li key={dependent.service.id} className="flex justify-between gap-4">
						<span className="truncate">{dependent.service.name}</span>
						<span className="truncate text-muted-foreground">
							{dependent.keys.join(", ")}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
};
