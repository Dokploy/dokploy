import { ArrowUpRight, Eye } from "lucide-react";
import { DEMO_CLOUD_URL, DEMO_SELF_HOST_URL } from "~/lib/demo";
import { HangingSign, signActionClass } from "./hanging-sign";

const Arrow = () => (
	<ArrowUpRight className="size-3.5 transition-transform group-hover/action:translate-x-0.5 group-hover/action:-translate-y-0.5 motion-reduce:transition-none" />
);

export const DemoBanner = () => (
	<HangingSign icon={Eye}>
		<span className="truncate">
			<span className="font-medium text-foreground">Read-only demo</span>
			<span className="max-[1500px]:hidden"> · editing is turned off</span>
		</span>
		<span aria-hidden className="h-3.5 w-px flex-none bg-border" />
		<a
			href={DEMO_CLOUD_URL}
			target="_blank"
			rel="noopener"
			className={signActionClass}
		>
			<span>
				<span className="sr-only">Sign up for </span>
				<span className="max-sm:sr-only">Dokploy </span>Cloud
			</span>
			<Arrow />
		</a>
		<span>or</span>
		<a
			href={DEMO_SELF_HOST_URL}
			target="_blank"
			rel="noopener"
			className={signActionClass}
		>
			Self-host
			<Arrow />
		</a>
	</HangingSign>
);
