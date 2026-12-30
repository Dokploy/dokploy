import { Search } from "lucide-react";
import { isMac } from "~/lib/is-mac";

const openSearch = () =>
	document.dispatchEvent(
		new KeyboardEvent("keydown", { code: "KeyK", metaKey: true }),
	);

export const SearchButton = () => (
	<button
		type="button"
		aria-label="Search"
		title="Search"
		onClick={openSearch}
		className="flex size-8 flex-none items-center justify-center gap-2 rounded-lg border border-input bg-sidebar text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring xl:w-52 xl:justify-start xl:px-2"
	>
		<Search className="size-4 flex-none" />
		<span className="flex-1 truncate max-xl:hidden">Search...</span>
		<span className="flex gap-1 max-xl:hidden">
			{[isMac() ? "⌘" : "Ctrl", "K"].map((key) => (
				<kbd
					key={key}
					className="flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1 font-sans text-[11px] font-medium"
				>
					{key}
				</kbd>
			))}
		</span>
	</button>
);
