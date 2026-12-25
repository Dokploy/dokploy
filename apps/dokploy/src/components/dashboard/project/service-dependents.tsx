import { api } from "~/utils/api";
import { useConnections } from "./canvas-connections";
import { type CanvasService, getEnvironmentServices } from "./services";

/** Warns about the services that lose a connection when this one goes away. */
export const ServiceDependents = ({ service }: { service: CanvasService }) => {
	const { environmentId } = service;
	const connections = useConnections(environmentId);
	const { data: environment } = api.environment.one.useQuery({ environmentId });
	const services = getEnvironmentServices(environment);
	const dependents = connections.flatMap(({ from, to, keys }) => {
		const dependent = services.find((s) => s.id === from);
		return to === service.id && dependent ? [{ ...dependent, keys }] : [];
	});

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
					<li key={dependent.id} className="flex justify-between gap-4">
						<span className="truncate">{dependent.name}</span>
						<span className="truncate text-muted-foreground">
							{dependent.keys.join(", ")}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
};
