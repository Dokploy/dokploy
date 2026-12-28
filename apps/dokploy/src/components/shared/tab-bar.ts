import { cn } from "~/lib/utils";

export const TAB_BAR =
	"app-stack no-scrollbar relative flex w-full flex-none gap-0.5 overflow-x-auto p-[3px]";

export const tabItem = (active: boolean) =>
	cn(
		"flex h-8 flex-none items-center gap-1.5 rounded-[9px] border border-transparent px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
		active && "border-border bg-background text-foreground shadow-xs",
	);
