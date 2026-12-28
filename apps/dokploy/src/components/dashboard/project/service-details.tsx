import { lazy, Suspense } from "react";
import { Skeleton } from "~/components/ui/skeleton";
import type { CanvasService } from "./services";

// Each panel pulls in every tab of its service type, so they load only once a service is opened.
const ApplicationPanel = lazy(() =>
	import("./application-panel").then((m) => ({ default: m.ApplicationPanel })),
);
const ComposePanel = lazy(() =>
	import("./compose-panel").then((m) => ({ default: m.ComposePanel })),
);
const DatabasePanel = lazy(() =>
	import("./database-panel").then((m) => ({ default: m.DatabasePanel })),
);

const PanelFallback = () => (
	<div className="flex min-h-0 flex-1 flex-col bg-background">
		<div className="px-3 sm:px-5 flex flex-col gap-3 pt-5">
			<div className="flex items-center gap-3">
				<Skeleton className="size-9" />
				<div className="flex flex-1 flex-col gap-1.5">
					<Skeleton className="h-4 w-32" />
					<Skeleton className="h-3 w-56 max-w-full" />
				</div>
			</div>
			<div className="flex h-10 items-center gap-4 border-b border-border">
				{[80, 40, 64, 72].map((width) => (
					<Skeleton key={width} className="h-3" style={{ width }} />
				))}
			</div>
		</div>
		<div className="px-3 sm:px-5 flex flex-col gap-3 py-5">
			<Skeleton className="h-16 w-full" />
			<Skeleton className="h-16 w-full" />
			<Skeleton className="h-16 w-full" />
		</div>
	</div>
);

export const ServiceDetails = ({ service }: { service: CanvasService }) => (
	<Suspense fallback={<PanelFallback />}>
		{service.type === "application" ? (
			<ApplicationPanel key={service.id} service={service} />
		) : service.type === "compose" ? (
			<ComposePanel key={service.id} service={service} />
		) : (
			<DatabasePanel key={service.id} service={service} type={service.type} />
		)}
	</Suspense>
);
