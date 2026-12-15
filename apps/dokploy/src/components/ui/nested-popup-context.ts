let lastNestedPopupCloseAt = 0;

export function markNestedPopupClosed() {
	lastNestedPopupCloseAt = performance.now();
}

export function wasNestedPopupJustClosed() {
	return performance.now() - lastNestedPopupCloseAt < 100;
}

const DIALOG_CLOSED_EVENT = "dokploy:dialog-closed";

// Dialogs opened from a menu item live inside the menu (closing it first would unmount them), so the menu has to close once the dialog does.
export function notifyDialogClosed() {
	window.dispatchEvent(new Event(DIALOG_CLOSED_EVENT));
}

export function onDialogClosed(listener: () => void) {
	window.addEventListener(DIALOG_CLOSED_EVENT, listener);
	return () => window.removeEventListener(DIALOG_CLOSED_EVENT, listener);
}
