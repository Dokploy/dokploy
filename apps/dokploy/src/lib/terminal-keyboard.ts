import type { Terminal } from "@xterm/xterm";

// xterm's platform detection mistakes the bundled Next.js `process` polyfill
// for Node.js, so it never treats Option/Alt as third-level shift on macOS and
// swallows composed characters like Option+L (@ on German layouts).
// https://github.com/Dokploy/dokploy/issues/4297
export const fixMacOsAltKeys = (term: Terminal) => {
	if (!/Mac/.test(navigator.platform)) {
		return;
	}
	term.attachCustomKeyEventHandler((event) => {
		if (
			event.type === "keydown" &&
			event.altKey &&
			!event.ctrlKey &&
			!event.metaKey &&
			event.key.length === 1
		) {
			event.preventDefault();
			term.input(event.key);
			return false;
		}
		return true;
	});
};

// Ctrl+Shift+C and Ctrl+Insert copy the current selection on Windows and Linux.
// Without them the only way out of the terminal is the browser's own Copy, which
// needs a right click, while every other web terminal people use copies with a
// keyboard shortcut. https://github.com/Dokploy/dokploy/issues/6290
//
// Chrome and Firefox both open their inspector on Ctrl+Shift+C, so the event has
// to be cancelled as well as the key kept from the shell. Checked in real Chrome
// 157 and Firefox 162 windows on Linux: without the cancel the toolbox opens over
// the terminal, with it the inspector stays closed and the selection reaches the
// clipboard. Ctrl+Insert is the classic terminal copy and no browser claims it.
export const attachCopyShortcuts = (term: Terminal) => {
	// macOS already copies with Cmd+C through the browser, and fixMacOsAltKeys
	// owns the custom key handler there.
	if (/Mac/.test(navigator.platform)) {
		return;
	}
	term.attachCustomKeyEventHandler((event) => {
		if (event.type !== "keydown" || !event.ctrlKey || event.altKey) {
			return true;
		}
		const isCtrlShiftC = event.shiftKey && event.key.toLowerCase() === "c";
		const isCtrlInsert = !event.shiftKey && event.key === "Insert";
		if (!isCtrlShiftC && !isCtrlInsert) {
			return true;
		}
		const selection = term.getSelection();
		// Nothing selected: leave the key alone instead of copying an empty string.
		if (!selection) {
			return true;
		}
		// Returning false only stops xterm from sending the key, so the browser
		// action has to be cancelled here as well.
		event.preventDefault();
		copyToClipboard(selection);
		return false;
	});
};

const copyToClipboard = (text: string) => {
	if (navigator.clipboard?.writeText) {
		void navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
		return;
	}
	// Dokploy is often served over plain HTTP on a LAN address, where the async
	// clipboard API is unavailable.
	legacyCopy(text);
};

const legacyCopy = (text: string) => {
	const textarea = document.createElement("textarea");
	textarea.value = text;
	textarea.setAttribute("readonly", "");
	textarea.style.position = "fixed";
	textarea.style.top = "-1000px";
	document.body.appendChild(textarea);
	textarea.select();
	try {
		document.execCommand("copy");
	} finally {
		document.body.removeChild(textarea);
	}
};
