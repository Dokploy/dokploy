import { ArrowUpRight, Eye } from "lucide-react";
import { DEMO_CLOUD_URL, DEMO_SELF_HOST_URL } from "~/lib/demo";

const linkClass =
	"inline-flex items-center gap-0.5 font-medium text-foreground hover:underline";

export const DemoBanner = () => (
	<div
		data-banner
		className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 mx-4 rounded-lg border border-border bg-card px-4 py-2 text-[14px] text-muted-foreground"
	>
		<span className="flex items-center gap-2">
			<Eye className="size-3.5 shrink-0" />
			<span>
				<span className="font-medium text-foreground">Read-only demo.</span>
				<span className="max-sm:hidden">
					{" "}
					Look around freely, editing is turned off.
				</span>
			</span>
		</span>
		<span>
			<a
				href={DEMO_CLOUD_URL}
				target="_blank"
				rel="noopener"
				className={linkClass}
			>
				Sign up for Dokploy Cloud
				<ArrowUpRight className="size-3.5" />
			</a>{" "}
			or{" "}
			<a
				href={DEMO_SELF_HOST_URL}
				target="_blank"
				rel="noopener"
				className={linkClass}
			>
				Self-host
				<ArrowUpRight className="size-3.5" />
			</a>
		</span>
	</div>
);
