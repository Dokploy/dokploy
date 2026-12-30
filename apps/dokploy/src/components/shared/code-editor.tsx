import {
	autocompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
	type CompletionSource,
} from "@codemirror/autocomplete";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import {
	getIndentUnit,
	indentService,
	StreamLanguage,
} from "@codemirror/language";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { search, searchKeymap } from "@codemirror/search";
import { EditorView, keymap } from "@codemirror/view";
import { githubDarkInit, githubLightInit } from "@uiw/codemirror-theme-github";
import CodeMirror, { type ReactCodeMirrorProps } from "@uiw/react-codemirror";
import { useTheme } from "next-themes";
import { cn } from "~/lib/utils";

const appSurface = {
	background: "var(--editor)",
	foreground: "var(--foreground)",
	caret: "var(--foreground)",
	gutterBackground: "transparent",
	gutterForeground:
		"color-mix(in oklab, var(--muted-foreground) 60%, transparent)",
	gutterBorder: "transparent",
	lineHighlight: "color-mix(in oklab, var(--accent) 50%, transparent)",
};

const darkTheme = githubDarkInit({ settings: appSurface });
const lightTheme = githubLightInit({ settings: appSurface });

// Docker Compose completion options
const dockerComposeServices = [
	{ label: "services", type: "keyword", info: "Define services" },
	{ label: "version", type: "keyword", info: "Specify compose file version" },
	{ label: "volumes", type: "keyword", info: "Define volumes" },
	{ label: "networks", type: "keyword", info: "Define networks" },
	{ label: "configs", type: "keyword", info: "Define configuration files" },
	{ label: "secrets", type: "keyword", info: "Define secrets" },
	{ label: "models", type: "keyword", info: "Define AI models" },
].map((opt) => ({
	...opt,
	apply: (
		view: EditorView,
		completion: Completion,
		from: number,
		to: number,
	) => {
		const insert = `${completion.label}:`;
		view.dispatch({
			changes: {
				from,
				to,
				insert,
			},
			selection: { anchor: from + insert.length },
		});
	},
}));

const dockerComposeServiceOptions = [
	{
		label: "image",
		type: "keyword",
		info: "Specify the image to start the container from",
	},
	{ label: "build", type: "keyword", info: "Build configuration" },
	{ label: "command", type: "keyword", info: "Override the default command" },
	{ label: "container_name", type: "keyword", info: "Custom container name" },
	{
		label: "depends_on",
		type: "keyword",
		info: "Express dependency between services",
	},
	{ label: "environment", type: "keyword", info: "Add environment variables" },
	{
		label: "env_file",
		type: "keyword",
		info: "Add environment variables from a file",
	},
	{
		label: "expose",
		type: "keyword",
		info: "Expose ports without publishing them",
	},
	{ label: "ports", type: "keyword", info: "Expose ports" },
	{
		label: "volumes",
		type: "keyword",
		info: "Mount host paths or named volumes",
	},
	{ label: "restart", type: "keyword", info: "Restart policy" },
	{ label: "networks", type: "keyword", info: "Networks to join" },
	{
		label: "models",
		type: "keyword",
		info: "AI models to use, referencing top-level models",
	},
].map((opt) => ({
	...opt,
	apply: (
		view: EditorView,
		completion: Completion,
		from: number,
		to: number,
	) => {
		const insert = `${completion.label}: `;
		view.dispatch({
			changes: {
				from,
				to,
				insert,
			},
			selection: { anchor: from + insert.length },
		});
	},
}));

// The indentNodeProp shipped with @codemirror/lang-yaml computes wrong
// column-based indents on Enter (odd/inconsistent amounts, see #4650), so
// indentation is resolved line-based here: keep the current indent, align
// list-entry keys after the dash marker, and go one unit deeper after a
// line that opens a block (ending in ":", "|" or ">").
const yamlIndent = indentService.of((context, pos) => {
	const line = context.state.doc.lineAt(pos);
	const before = context.state.doc.sliceString(line.from, pos);
	const indent = /^ */.exec(before)?.[0].length ?? 0;
	const trimmed = before.trim();
	if (!trimmed || trimmed.startsWith("#")) {
		return indent;
	}
	const base =
		trimmed.startsWith("- ") && /:\s/.test(trimmed) ? indent + 2 : indent;
	if (/[:|>]$/.test(trimmed)) {
		return base + getIndentUnit(context.state);
	}
	return base;
});

function dockerComposeComplete(
	context: CompletionContext,
): CompletionResult | null {
	const word = context.matchBefore(/\w*/);
	if (!word || (!word.text && !context.explicit)) return null;

	// Check if we're at the root level
	const line = context.state.doc.lineAt(context.pos);
	const indentation = /^\s*/.exec(line.text)?.[0].length || 0;

	// If we're at the root level
	if (indentation === 0) {
		return {
			from: word.from,
			options: dockerComposeServices,
			validFor: /^\w*$/,
		};
	}

	// If we're inside a service definition
	if (indentation === 4) {
		return {
			from: word.from,
			options: dockerComposeServiceOptions,
			validFor: /^\w*$/,
		};
	}

	return null;
}

interface Props extends ReactCodeMirrorProps {
	wrapperClassName?: string;
	disabled?: boolean;
	language?: "yaml" | "json" | "properties" | "shell" | "css";
	lineWrapping?: boolean;
	lineNumbers?: boolean;
	completionSource?: CompletionSource;
}

export const CodeEditor = ({
	className,
	wrapperClassName,
	language = "yaml",
	lineNumbers = true,
	lineWrapping,
	completionSource,
	...props
}: Props) => {
	const { resolvedTheme: theme, forcedTheme } = useTheme();
	const resolvedTheme = forcedTheme ?? theme;
	return (
		<div className={cn("overflow-auto", wrapperClassName)}>
			<CodeMirror
				basicSetup={{
					lineNumbers,
					foldGutter: true,
					highlightSelectionMatches: true,
					highlightActiveLine: !props.disabled,
					allowMultipleSelections: true,
				}}
				theme={resolvedTheme === "dark" ? darkTheme : lightTheme}
				extensions={[
					search(),
					keymap.of(searchKeymap),
					language === "yaml"
						? [yamlIndent, yaml()]
						: language === "json"
							? json()
							: language === "css"
								? css()
								: language === "shell"
									? StreamLanguage.define(shell)
									: StreamLanguage.define({
											...properties,
											// The legacy properties mode lacks comment metadata, so
											// CodeMirror's toggle-comment shortcut (Mod-/) has no comment
											// token to use. Declare `#` as the line comment for env editors.
											languageData: { commentTokens: { line: "#" } },
										}),
					lineWrapping ? EditorView.lineWrapping : [],
					completionSource
						? autocompletion({
								override: [completionSource],
							})
						: language === "yaml"
							? autocompletion({
									override: [dockerComposeComplete],
								})
							: [],
				]}
				{...props}
				editable={!props.disabled && props.editable !== false}
				className={cn(
					"w-full h-full text-sm leading-relaxed relative",
					`cm-theme-${resolvedTheme}`,
					className,
				)}
			>
				{props.disabled && (
					<div className="absolute top-0 rounded-md left-0 w-full h-full  flex items-center justify-center z-10 [background:var(--overlay)] h-full" />
				)}
			</CodeMirror>
		</div>
	);
};
