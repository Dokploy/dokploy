import { cn } from "~/lib/utils";

export const TAB_BAR =
	"app-stack no-scrollbar relative isolate flex w-full flex-none gap-0.5 overflow-x-auto p-[3px]";

/** Ref for the active tab: on a narrow screen it can sit outside the visible part of the bar. */
export const centerInTabBar = (tab: HTMLElement | null) => {
	const bar = tab?.parentElement;
	if (bar) {
		bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
	}
};

export const tabItem = (active: boolean) =>
	cn(
		"flex h-8 flex-none items-center gap-1.5 rounded-[9px] border border-transparent px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
		active && "border-border bg-background text-foreground shadow-xs",
	);
