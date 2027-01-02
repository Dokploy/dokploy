import { createContext } from "react";

let lastNestedPopupCloseAt = 0;

export function markNestedPopupClosed() {
	lastNestedPopupCloseAt = performance.now();
}

export function wasNestedPopupJustClosed() {
	return performance.now() - lastNestedPopupCloseAt < 100;
}

// A menu closes when the pointer goes down, but the dialog around it only reacts on release, however long the press takes.
export function wasNestedPopupClosedByPress(pointerDown: PointerEvent) {
	return lastNestedPopupCloseAt >= pointerDown.timeStamp;
}

// Dialogs opened from a menu item live inside the menu (closing it first would unmount them), so the menu has to close once the dialog does.
// Only the menu that owns the dialog closes: each dialog resets this for its own content, so closing a dialog nested inside it leaves the menu open.
export const CloseOwnerMenuContext = createContext<(() => void) | null>(null);
