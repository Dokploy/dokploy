import { Loader2 } from "lucide-react";
import { lazy, Suspense } from "react";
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
	<div className="absolute inset-y-0 right-0 z-20 flex w-[max(60%,480px)] max-w-full items-center justify-center border-l border-border bg-background text-muted-foreground max-md:w-full">
		<Loader2 className="size-4 animate-spin" />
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
