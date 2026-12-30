import { createFileRoute } from "@tanstack/react-router";
import {
	ServicesPage,
	type ServicesSearch,
} from "~/components/dashboard/services/services-page";
import { OverviewSkeleton } from "~/components/layouts/page-skeletons";

const VIEWS = ["domains", "deployments", "backups"] as const;

const asString = (value: unknown) =>
	value === undefined || value === "" ? undefined : String(value);

export const Route = createFileRoute("/_app/services")({
	validateSearch: (search: Record<string, unknown>): ServicesSearch => ({
		view: VIEWS.find((view) => view === search.view),
		q: asString(search.q),
		status: asString(search.status),
		project: asString(search.project),
		type: asString(search.type),
		server: asString(search.server),
		destination: asString(search.destination),
		service: asString(search.service),
		sort: asString(search.sort),
	}),
	pendingComponent: OverviewSkeleton,
	component: ServicesPage,
});
