import { ApplicationPanel } from "./application-panel";
import { ComposePanel } from "./compose-panel";
import { DatabasePanel } from "./database-panel";
import type { CanvasService } from "./services";

export const ServiceDetails = ({ service }: { service: CanvasService }) => {
	if (service.type === "application") {
		return <ApplicationPanel key={service.id} service={service} />;
	}
	if (service.type === "compose") {
		return <ComposePanel key={service.id} service={service} />;
	}
	return (
		<DatabasePanel key={service.id} service={service} type={service.type} />
	);
};
