import { Sparkles } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
	DEMO_CLOUD_URL,
	DEMO_EDITING_MESSAGE,
	DEMO_SELF_HOST_URL,
} from "~/lib/demo";

export const DemoBanner = () => (
	<div className="sticky top-0 z-20 mx-4 mt-4 rounded-lg border border-primary/20 bg-primary/10 px-4 py-2 text-center text-sm leading-8">
		<Sparkles className="mr-2 inline h-4 w-4 align-[-3px] text-primary" />
		{DEMO_EDITING_MESSAGE}. For the full experience, use{" "}
		<Button
			size="sm"
			variant="default"
			className="mx-0.5 h-7 align-middle"
			asChild
		>
			<a href={DEMO_CLOUD_URL} target="_blank" rel="noopener">
				Dokploy Cloud
			</a>
		</Button>{" "}
		or{" "}
		<Button
			size="sm"
			variant="outline"
			className="mx-0.5 h-7 align-middle"
			asChild
		>
			<a href={DEMO_SELF_HOST_URL} target="_blank" rel="noopener">
				Self-host Dokploy
			</a>
		</Button>
		.
	</div>
);
