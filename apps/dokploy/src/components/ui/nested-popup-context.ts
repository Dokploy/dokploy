import { createContext } from "react";

let lastNestedPopupCloseAt = 0;

export function markNestedPopupClosed() {
	lastNestedPopupCloseAt = performance.now();
}

export function wasNestedPopupJustClosed() {
	return performance.now() - lastNestedPopupCloseAt < 100;
}

// Dialogs opened from a menu item live inside the menu (closing it first would unmount them), so the menu has to close once the dialog does.
// Only the menu that owns the dialog closes: each dialog resets this for its own content, so closing a dialog nested inside it leaves the menu open.
export const CloseOwnerMenuContext = createContext<(() => void) | null>(null);
