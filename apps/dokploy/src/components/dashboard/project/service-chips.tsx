import type { CanvasService } from "./services";

export const ServiceChips = ({ services }: { services: CanvasService[] }) => (
	<ul className="flex max-h-40 w-full flex-wrap gap-1.5 overflow-y-auto">
		{services.map((service) => (
			<li
				key={service.id}
				className="rounded-md border border-border px-2 py-1 text-xs"
			>
				{service.name}
			</li>
		))}
	</ul>
);
