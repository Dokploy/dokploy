import type { CompletionSource } from "@codemirror/autocomplete";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { useFormContext } from "react-hook-form";
import { CodeEditor } from "~/components/shared/code-editor";
import {
	EnvVariableList,
	type SharedEnv,
} from "~/components/shared/env-variable-list";
import { VaultImportDialog } from "~/components/shared/vault-import-dialog";
import { Button } from "~/components/ui/button";
import {
	FormControl,
	FormField,
	FormItem,
	FormMessage,
} from "~/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";

const VIEW_KEY = "env-editor-view";

interface Props {
	name: string;
	title: string;
	description?: ReactNode;
	placeholder: string;
	completionSource?: CompletionSource;
	projectId?: string;
	environmentId?: string;
	editorClassName?: string;
	readOnly?: boolean;
	/** Project and environment variables this service can refer to. */
	shared?: SharedEnv;
}

export const Secrets = (props: Props) => {
	const [masked, setMasked] = useState(true);
	const [view, setView] = useState(() =>
		localStorage.getItem(VIEW_KEY) === "raw" ? "raw" : "list",
	);
	const form = useFormContext<Record<string, string>>();

	return (
		<FormField
			control={form.control}
			name={props.name}
			render={({ field }) => (
				<Tabs
					value={view}
					onValueChange={(next) => {
						setView(next);
						localStorage.setItem(VIEW_KEY, next);
					}}
					asChild
				>
					<FormItem className="gap-2">
						<div className="flex items-end justify-between gap-3">
							<div className="min-w-0">
								<p className="text-sm font-medium">{props.title}</p>
								{props.description && (
									<p className="text-xs text-muted-foreground">
										{props.description}
									</p>
								)}
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<TabsList
									aria-label={`${props.title} view`}
									className="group-data-horizontal/tabs:h-8"
								>
									<TabsTrigger value="list" className="px-2.5 py-0 text-xs">
										List
									</TabsTrigger>
									<TabsTrigger value="raw" className="px-2.5 py-0 text-xs">
										Raw
									</TabsTrigger>
								</TabsList>
								{!props.readOnly && (
									<VaultImportDialog
										projectId={props.projectId}
										environmentId={props.environmentId}
										currentEnv={field.value ?? ""}
										onImport={(next) =>
											form.setValue(props.name, next, { shouldDirty: true })
										}
									/>
								)}
								<Button
									type="button"
									variant="ghost"
									size="icon-sm"
									className="text-muted-foreground"
									aria-label={masked ? "Show values" : "Hide values"}
									onClick={() => setMasked(!masked)}
								>
									{masked ? (
										<EyeIcon className="size-4" />
									) : (
										<EyeOffIcon className="size-4" />
									)}
								</Button>
							</div>
						</div>
						<TabsContent value="list" className="mt-0">
							<EnvVariableList
								value={field.value ?? ""}
								onChange={field.onChange}
								revealAll={!masked}
								readOnly={props.readOnly}
								shared={props.shared}
							/>
						</TabsContent>
						<TabsContent value="raw" className="mt-0">
							<FormControl>
								<CodeEditor
									style={
										{
											WebkitTextSecurity: masked ? "disc" : null,
										} as CSSProperties
									}
									language="properties"
									completionSource={props.completionSource}
									editable={!masked}
									disabled={props.readOnly}
									lineWrapping
									placeholder={props.placeholder}
									className={cn("h-72 font-mono", props.editorClassName)}
									{...field}
								/>
							</FormControl>
						</TabsContent>
						<FormMessage />
					</FormItem>
				</Tabs>
			)}
		/>
	);
};
