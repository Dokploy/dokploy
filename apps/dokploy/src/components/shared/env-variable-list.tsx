import copy from "copy-to-clipboard";
import {
	ChevronRight,
	Clipboard,
	EyeIcon,
	EyeOffIcon,
	Plus,
	Trash2,
} from "lucide-react";
import { type ClipboardEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import {
	createVariable,
	type EnvPart,
	type EnvVariable,
	isIntact,
	isVariable,
	mergeEnv,
	parseEnv,
	setValue,
	stringifyEnv,
} from "~/lib/env-file";
import { cn } from "~/lib/utils";

export interface SharedEnv {
	project?: string | null;
	environment?: string | null;
}

interface Props {
	value: string;
	onChange: (value: string) => void;
	revealAll: boolean;
	readOnly?: boolean;
	shared?: SharedEnv;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Rows read as a table; a field only shows its box when you point at it or edit it. */
const FIELD =
	"px-2 font-mono text-[13px] not-[:hover,:focus-visible,[aria-invalid=true]]:border-transparent! not-focus-visible:shadow-none! md:text-[13px]";

/** Only points to a shared variable or vault secret, so there is nothing to hide. */
const isReference = (value: string) => /^(\$\{\{[^}]+\}\})+$/.test(value);

export const EnvVariableList = ({
	value,
	onChange,
	revealAll,
	readOnly = false,
	shared,
}: Props) => {
	const [state, setState] = useState(() => ({
		text: value,
		parts: parseEnv(value),
	}));
	const [focusId, setFocusId] = useState<number>();
	const addButton = useRef<HTMLButtonElement>(null);

	// Discard, a refetch or a vault import replaced the text.
	if (value !== state.text) {
		setState({ text: value, parts: parseEnv(value) });
	}

	const { parts } = state;
	const variables = parts.filter(isVariable);
	const hasComments = parts.some(
		(part) => !isVariable(part) && part.includes("#"),
	);

	const update = (next: EnvPart[]) => {
		const text = stringifyEnv(next);
		// Deleting or renaming can still pair up quotes; show what the server will read then.
		setState({ text, parts: isIntact(next) ? next : parseEnv(text) });
		if (text !== value) onChange(text);
	};

	const add = (key = "", rawValue = "") => {
		const variable = createVariable(key, rawValue);
		if (!key) setFocusId(variable.id);
		update([...parts, variable]);
	};

	const pasteInto = (
		variable: EnvVariable,
		event: ClipboardEvent<HTMLInputElement>,
	) => {
		const text = event.clipboardData.getData("text");
		if (!parseEnv(text).some(isVariable)) return;
		event.preventDefault();
		const isBlank = !variable.key && !variable.value;
		const result = mergeEnv(
			isBlank ? parts.filter((part) => part !== variable) : parts,
			text,
		);
		update(result.parts);
		addButton.current?.focus();
		toast.success(
			[
				result.added && `${count(result.added, "variable")} added`,
				result.updated && `${count(result.updated, "variable")} updated`,
			]
				.filter(Boolean)
				.join(", "),
		);
	};

	return (
		<div className="@container flex flex-col gap-3">
			{variables.length > 0 ? (
				<ul className="divide-y divide-border rounded-lg border border-border">
					{variables.map((variable, index) => (
						<VariableRow
							key={variable.id}
							variable={variable}
							isOverridden={
								!!variable.key &&
								variables.slice(index + 1).some((v) => v.key === variable.key)
							}
							revealAll={revealAll}
							readOnly={readOnly}
							autoFocus={variable.id === focusId}
							onChange={(next) =>
								update(parts.map((part) => (part === variable ? next : part)))
							}
							onValueChange={(next) => update(setValue(parts, variable, next))}
							onPaste={(event) => pasteInto(variable, event)}
							onDelete={() => {
								update(parts.filter((part) => part !== variable));
								addButton.current?.focus();
							}}
						/>
					))}
				</ul>
			) : (
				<p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
					{readOnly
						? "No variables."
						: "No variables yet. Use Add variable to type one or paste a .env file."}
				</p>
			)}
			{(!readOnly || hasComments) && (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					{!readOnly && (
						<Button
							ref={addButton}
							type="button"
							variant="outline"
							size="sm"
							onClick={() => add()}
						>
							<Plus />
							Add variable
						</Button>
					)}
					{hasComments && (
						<p className="text-xs text-muted-foreground">
							Comments are kept. Switch to Raw to see them.
						</p>
					)}
				</div>
			)}
			{shared && (
				<SharedVariables
					shared={shared}
					variables={variables}
					readOnly={readOnly}
					onUse={add}
				/>
			)}
		</div>
	);
};

const VariableRow = ({
	variable,
	isOverridden,
	revealAll,
	readOnly,
	autoFocus,
	onChange,
	onValueChange,
	onPaste,
	onDelete,
}: {
	variable: EnvVariable;
	isOverridden: boolean;
	revealAll: boolean;
	readOnly: boolean;
	autoFocus: boolean;
	onChange: (variable: EnvVariable) => void;
	onValueChange: (value: string) => void;
	onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
	onDelete: () => void;
}) => {
	const { key, value } = variable;
	const name = key || "new variable";
	const messageId = useId();
	const valueRef = useRef<HTMLTextAreaElement | null>(null);
	const focusValue = useRef(false);
	const [toggled, setToggled] = useState({ revealAll, visible: revealAll });
	// Showing or hiding the whole list replaces what was set per row.
	if (toggled.revealAll !== revealAll) {
		setToggled({ revealAll, visible: revealAll });
	}
	const isVisible = toggled.visible || !value || isReference(value);
	const setVisible = (visible: boolean) => setToggled({ revealAll, visible });

	const message = variable.unsupported
		? "This mix of quotes can't be stored in this .env file, so the previous value is kept."
		: !key && value
			? "Add a name, otherwise this variable isn't saved."
			: isOverridden
				? "Set again further down. The last one is used."
				: undefined;

	return (
		<li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 p-1 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
			<Input
				aria-label={key ? `Name of ${key}` : "Variable name"}
				className={cn("h-9", FIELD)}
				placeholder="NAME or paste a .env file"
				spellCheck={false}
				autoCapitalize="none"
				autoComplete="off"
				autoFocus={autoFocus}
				readOnly={readOnly}
				value={key}
				onChange={(event) =>
					onChange({
						...variable,
						key: event.target.value.replace(/[^\w.-]/g, "_"),
					})
				}
				onPaste={readOnly ? undefined : onPaste}
				onKeyDown={(event) => {
					if (event.key !== "Enter") return;
					event.preventDefault();
					if (isVisible) valueRef.current?.focus();
				}}
			/>
			<div className="col-span-2 row-start-2 min-w-0 @lg:col-span-1 @lg:row-start-auto">
				{isVisible ? (
					<Textarea
						ref={(node) => {
							valueRef.current = node;
							if (node && focusValue.current) {
								focusValue.current = false;
								node.focus();
								node.setSelectionRange(node.value.length, node.value.length);
							}
						}}
						aria-label={`Value of ${name}`}
						aria-invalid={variable.unsupported}
						aria-describedby={message ? messageId : undefined}
						className={cn(
							"max-h-60 min-h-9 resize-none py-[7px] leading-5 md:leading-5",
							FIELD,
						)}
						rows={1}
						placeholder={readOnly ? "Empty" : "Value"}
						spellCheck={false}
						autoCapitalize="none"
						autoComplete="off"
						readOnly={readOnly}
						value={value}
						// Otherwise the field would be masked while someone types in it.
						onFocus={() => setVisible(true)}
						onChange={(event) => onValueChange(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || event.shiftKey) return;
							event.preventDefault();
							event.currentTarget.blur();
						}}
					/>
				) : (
					<button
						type="button"
						aria-label={`${readOnly ? "Show" : "Show and edit"} value of ${name}`}
						className={cn(
							"flex h-9 w-full cursor-text items-center rounded-lg border border-input text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
							FIELD,
						)}
						onClick={() => {
							focusValue.current = true;
							setVisible(true);
						}}
					>
						{/* Always the same length, so it doesn't give the size of a secret away. */}
						••••••••••••
					</button>
				)}
			</div>
			<div className="col-start-2 row-start-1 flex h-9 items-center @lg:col-start-3">
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label={`${isVisible ? "Hide" : "Show"} value of ${name}`}
					disabled={!value || isReference(value)}
					onClick={() => setVisible(!isVisible)}
				>
					{isVisible ? <EyeOffIcon /> : <EyeIcon />}
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					className="text-muted-foreground"
					aria-label={`Copy value of ${name}`}
					disabled={!value}
					onClick={() => {
						copy(value);
						toast.success("Value copied");
					}}
				>
					<Clipboard />
				</Button>
				{!readOnly && (
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground hover:text-destructive"
						aria-label={`Delete ${name}`}
						onClick={onDelete}
					>
						<Trash2 />
					</Button>
				)}
			</div>
			{message && (
				<p
					id={messageId}
					className="col-span-full px-2 pb-1.5 text-xs text-muted-foreground"
				>
					{message}
				</p>
			)}
		</li>
	);
};

const SharedVariables = ({
	shared,
	variables,
	readOnly,
	onUse,
}: {
	shared: SharedEnv;
	variables: EnvVariable[];
	readOnly: boolean;
	onUse: (key: string, rawValue: string) => void;
}) => {
	const items = (["project", "environment"] as const).flatMap((scope) =>
		[
			...new Set(
				parseEnv(shared[scope] ?? "")
					.filter(isVariable)
					.map((variable) => variable.key),
			),
		].map((key) => ({ scope, key, reference: `\${{${scope}.${key}}}` })),
	);
	if (items.length === 0) return null;

	return (
		<Collapsible className="group/shared flex flex-col gap-2">
			<CollapsibleTrigger className="flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground">
				<ChevronRight className="size-3.5 transition-transform group-data-[state=open]/shared:rotate-90" />
				Shared variables ({items.length})
			</CollapsibleTrigger>
			<CollapsibleContent className="flex flex-col gap-2">
				<p className="text-xs text-muted-foreground">
					Set on the project or environment. This service only gets the ones you
					use here.
				</p>
				<ul className="divide-y divide-border rounded-lg border border-border">
					{items.map(({ scope, key, reference }) => {
						const isUsed = variables.some((v) => v.value.includes(reference));
						const isTaken = variables.some((v) => v.key === key);
						return (
							<li
								key={reference}
								className="flex min-h-11 items-center gap-3 px-3 py-1.5"
							>
								<span className="min-w-0 truncate font-mono text-[13px]">
									{key}
								</span>
								<span className="shrink-0 text-xs text-muted-foreground">
									{scope === "project" ? "Project" : "Environment"}
								</span>
								<span className="ml-auto shrink-0 text-xs text-muted-foreground">
									{isUsed ? (
										"In use"
									) : isTaken ? (
										"Name already set above"
									) : readOnly ? null : (
										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-label={`Use ${key}`}
											onClick={() => onUse(key, reference)}
										>
											Use
										</Button>
									)}
								</span>
							</li>
						);
					})}
				</ul>
			</CollapsibleContent>
		</Collapsible>
	);
};
