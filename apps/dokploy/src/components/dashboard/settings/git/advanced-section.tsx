import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";

export const AdvancedSection = ({
	hint,
	children,
}: {
	hint: string;
	children: ReactNode;
}) => (
	<Collapsible className="rounded-lg border border-v2-line-2">
		<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
			<ChevronRight className="size-4 text-v2-muted transition-transform group-data-[state=open]:rotate-90" />
			Advanced
			<span className="ml-auto text-xs font-normal text-v2-muted">{hint}</span>
		</CollapsibleTrigger>
		<CollapsibleContent className="grid gap-4 border-t border-v2-line px-4 py-4">
			{children}
		</CollapsibleContent>
	</Collapsible>
);

export const FormError = ({ message }: { message?: string }) =>
	message ? (
		<p className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-400">
			{message}
		</p>
	) : null;
