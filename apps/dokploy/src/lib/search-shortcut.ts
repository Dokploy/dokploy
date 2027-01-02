import { isMac } from "~/lib/is-mac";

export const isSearchShortcut = (event: KeyboardEvent) => {
	if (event.shiftKey || event.altKey) return false;
	if (event.code === "KeyJ") return event.metaKey || event.ctrlKey;
	if (event.code !== "KeyK") return false;
	if (event.metaKey) return true;
	// Ctrl+K deletes to the end of the line in a shell, and in every text field on a Mac.
	return (
		event.ctrlKey &&
		!isMac() &&
		!(event.target instanceof Element && event.target.closest(".xterm"))
	);
};
