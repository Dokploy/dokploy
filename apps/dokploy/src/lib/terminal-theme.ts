import type { ITerminalOptions } from "@xterm/xterm";

export const TERMINAL_BACKGROUND = "#0c0c0d";

// Always dark, whatever the app theme: shells and the tools run in them assume
// a dark background for their ANSI colors.
export const terminalOptions: ITerminalOptions = {
	cursorBlink: true,
	cursorStyle: "bar",
	convertEol: true,
	fontFamily:
		'ui-monospace, "SF Mono", SFMono-Regular, Menlo, "JetBrains Mono", "Cascadia Code", Consolas, "Liberation Mono", monospace',
	fontSize: 13,
	lineHeight: 1.25,
	letterSpacing: 0,
	scrollback: 5000,
	theme: {
		background: TERMINAL_BACKGROUND,
		foreground: "#e4e4e7",
		cursor: "#e4e4e7",
		cursorAccent: TERMINAL_BACKGROUND,
		selectionBackground: "#3f3f46",
		black: "#18181b",
		red: "#f87171",
		green: "#4ade80",
		yellow: "#facc15",
		blue: "#60a5fa",
		magenta: "#c084fc",
		cyan: "#22d3ee",
		white: "#d4d4d8",
		brightBlack: "#71717a",
		brightRed: "#fca5a5",
		brightGreen: "#86efac",
		brightYellow: "#fde047",
		brightBlue: "#93c5fd",
		brightMagenta: "#d8b4fe",
		brightCyan: "#67e8f9",
		brightWhite: "#fafafa",
	},
};
