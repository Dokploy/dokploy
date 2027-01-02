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
	<Collapsible className="rounded-lg border border-border">
		<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
			<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
			Advanced
			<span className="ml-auto text-xs font-normal text-muted-foreground">
				{hint}
			</span>
		</CollapsibleTrigger>
		<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4">
			{children}
		</CollapsibleContent>
	</Collapsible>
);

export const FormError = ({ message }: { message?: string }) =>
	message ? <p className="app-error">{message}</p> : null;
