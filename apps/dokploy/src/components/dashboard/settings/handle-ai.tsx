import { Textarea } from "~/components/ui/textarea";

("use client");

import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Check, ChevronDown, Pencil, PlugZap, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { SwitchRow } from "~/components/dashboard/application/schedules/schedule-fields";
import { Button } from "~/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandInput,
	CommandItem,
	CommandList,
} from "~/components/ui/command";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import {
	Form,
	FormControl,
	FormDescription,
	FormField,
	FormItem,
	FormLabel,
	FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const AI_PROVIDERS = [
	{ name: "OpenAI", apiUrl: "https://api.openai.com/v1" },
	{ name: "Anthropic", apiUrl: "https://api.anthropic.com/v1" },
	{
		name: "Google Gemini",
		apiUrl: "https://generativelanguage.googleapis.com/v1beta",
	},
	{ name: "Mistral", apiUrl: "https://api.mistral.ai/v1" },
	{ name: "Cohere", apiUrl: "https://api.cohere.ai/v2" },
	{ name: "Perplexity", apiUrl: "https://api.perplexity.ai" },
	{ name: "DeepInfra", apiUrl: "https://api.deepinfra.com/v1/openai" },
	{ name: "Ollama", apiUrl: "http://localhost:11434" },
	{ name: "OpenRouter", apiUrl: "https://openrouter.ai/api/v1" },
	{ name: "Z.AI", apiUrl: "https://api.z.ai/api/paas/v4" },
	{ name: "MiniMax", apiUrl: "https://api.minimax.io/v1" },
] as const;

const Schema = z.object({
	name: z.string().min(1, { message: "Name is required" }),
	apiUrl: z.string().url({ message: "Please enter a valid URL" }),
	apiKey: z.string(),
	model: z.string().min(1, { message: "Model is required" }),
	systemPrompt: z.string().max(4000),
	isEnabled: z.boolean(),
});

type Schema = z.infer<typeof Schema>;

interface Props {
	aiId?: string;
}

export const HandleAi = ({ aiId }: Props) => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
	const [modelSearch, setModelSearch] = useState("");
	const { data, refetch } = api.ai.one.useQuery(
		{
			aiId: aiId || "",
		},
		{
			enabled: !!aiId && open,
		},
	);
	const { data: customProviders } = api.ai.getCustomProviders.useQuery();
	const hasCustomProviders = (customProviders?.length ?? 0) > 0;
	const providerOptions: { name: string; apiUrl: string }[] = hasCustomProviders
		? (customProviders ?? [])
		: [...AI_PROVIDERS];
	const { mutateAsync, isPending } = aiId
		? api.ai.update.useMutation()
		: api.ai.create.useMutation();

	const form = useForm<Schema>({
		resolver: zodResolver(Schema),
		defaultValues: {
			name: "",
			apiUrl: "",
			apiKey: "",
			model: "",
			systemPrompt: "",
			isEnabled: true,
		},
	});

	useEffect(() => {
		if (data) {
			form.reset({
				name: data?.name ?? "",
				apiUrl: data?.apiUrl ?? "https://api.openai.com/v1",
				apiKey: data?.apiKey ?? "",
				model: data?.model ?? "",
				systemPrompt: data?.systemPrompt ?? "",
				isEnabled: data?.isEnabled ?? true,
			});
		}
		setModelSearch("");
		setModelPopoverOpen(false);
	}, [aiId, form, data]);

	const apiUrl = form.watch("apiUrl");
	const apiKey = form.watch("apiKey");

	// Any Ollama instance on the default port 11434 is treated as no-auth
	// (covers localhost and self-hosted LAN deployments). Ollama Cloud
	// (ollama.com on 443) falls through and requires an API key.
	const isLocalOllama = apiUrl.includes(":11434");
	const {
		data: models,
		isFetching: isLoadingServerModels,
		error: modelsError,
	} = api.ai.getModels.useQuery(
		{
			apiUrl: apiUrl ?? "",
			apiKey: apiKey ?? "",
			...(aiId ? { aiId } : {}),
		},
		{
			enabled: open && !!apiUrl && (isLocalOllama || !!apiKey),
		},
	);

	const onSubmit = async (data: Schema) => {
		try {
			await mutateAsync({
				...data,
				aiId: aiId || "",
			});

			utils.ai.getAll.invalidate();
			toast.success("AI settings saved successfully");
			refetch();
			setOpen(false);
		} catch (error) {
			toast.error("Failed to save AI settings", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(isOpen) => {
				setOpen(isOpen);
				if (!isOpen) {
					setModelSearch("");
					setModelPopoverOpen(false);
				}
			}}
		>
			<DialogTrigger asChild>
				{aiId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="xs">
						<Plus className="size-3.5" />
						Add provider
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{aiId ? "Edit AI provider" : "Add AI provider"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					{modelsError && (
						<div className="app-error">{modelsError.message}</div>
					)}
					<form
						id="hook-form-ai"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<div className="flex flex-col gap-2">
								<FormLabel>Preset</FormLabel>
								<Select
									onValueChange={(value) => {
										const provider = providerOptions.find(
											(p) => p.apiUrl === value,
										);
										if (provider) {
											form.setValue("name", provider.name);
											form.setValue("apiUrl", provider.apiUrl);
											form.setValue("model", "");
										}
									}}
								>
									<SelectTrigger>
										<SelectValue placeholder="Pick a provider" />
									</SelectTrigger>
									<SelectContent>
										{providerOptions.map((provider) => (
											<SelectItem
												key={`${provider.name}-${provider.apiUrl}`}
												value={provider.apiUrl}
											>
												{provider.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder="OpenAI" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="apiUrl"
								render={({ field }) => (
									<FormItem className={cn(isLocalOllama && "sm:col-span-2")}>
										<FormLabel>API URL</FormLabel>
										<FormControl>
											<Input
												placeholder="https://api.openai.com/v1"
												disabled={hasCustomProviders}
												{...field}
												onChange={(e) => {
													field.onChange(e);
													if (form.getValues("model")) {
														form.setValue("model", "");
													}
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>

							{!isLocalOllama && (
								<FormField
									control={form.control}
									name="apiKey"
									render={({ field }) => (
										<FormItem>
											<FormLabel>API key</FormLabel>
											<FormControl>
												<Input
													type="password"
													placeholder="sk-..."
													autoComplete="one-time-code"
													{...field}
													onChange={(e) => {
														field.onChange(e);
														if (form.getValues("model")) {
															form.setValue("model", "");
														}
													}}
												/>
											</FormControl>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}
						</div>
						{hasCustomProviders && (
							<p className="-mt-2 text-xs text-muted-foreground">
								Your organization restricts providers to its presets.
							</p>
						)}

						<FormField
							control={form.control}
							name="model"
							render={({ field }) => {
								const hasModels =
									!isLoadingServerModels && models && models.length > 0;
								const selectedModel = models?.find((m) => m.id === field.value);
								const filteredModels = (models ?? []).filter((model) =>
									model.id.toLowerCase().includes(modelSearch.toLowerCase()),
								);

								const displayModels =
									field.value &&
									!filteredModels.find((m) => m.id === field.value) &&
									selectedModel
										? [selectedModel, ...filteredModels]
										: filteredModels;

								return (
									<FormItem>
										<FormLabel>Model</FormLabel>
										{hasModels ? (
											<Popover
												open={modelPopoverOpen}
												onOpenChange={setModelPopoverOpen}
											>
												<PopoverTrigger asChild>
													<FormControl>
														<Button
															variant="outline"
															className={cn(
																"w-full justify-between font-normal",
																!field.value && "text-muted-foreground",
															)}
														>
															{field.value
																? (selectedModel?.id ?? field.value)
																: "Select a model"}
															<ChevronDown className="size-4 shrink-0 opacity-50" />
														</Button>
													</FormControl>
												</PopoverTrigger>
												<PopoverContent
													className="w-[calc(100vw-4rem)] p-0 sm:w-[400px]"
													align="start"
												>
													<Command>
														<CommandInput
															placeholder="Search or type a custom model..."
															value={modelSearch}
															onValueChange={setModelSearch}
														/>
														<CommandList>
															<CommandEmpty>
																{modelSearch ? (
																	<button
																		type="button"
																		className="w-full cursor-pointer px-2 py-1.5 text-left text-sm hover:bg-accent"
																		onClick={() => {
																			field.onChange(modelSearch);
																			setModelPopoverOpen(false);
																			setModelSearch("");
																		}}
																	>
																		Use custom model: "{modelSearch}"
																	</button>
																) : (
																	"No models found."
																)}
															</CommandEmpty>
															{displayModels.map((model) => (
																<CommandItem
																	key={model.id}
																	value={model.id}
																	onSelect={() => {
																		field.onChange(model.id);
																		setModelPopoverOpen(false);
																		setModelSearch("");
																	}}
																>
																	<Check
																		className={cn(
																			"mr-2 size-4",
																			field.value === model.id
																				? "opacity-100"
																				: "opacity-0",
																		)}
																	/>
																	{model.id}
																</CommandItem>
															))}
														</CommandList>
													</Command>
												</PopoverContent>
											</Popover>
										) : (
											<FormControl>
												<Input
													placeholder={
														isLoadingServerModels
															? "Loading models..."
															: "gpt-4o"
													}
													disabled={isLoadingServerModels}
													{...field}
												/>
											</FormControl>
										)}
										<FormMessage />
									</FormItem>
								);
							}}
						/>

						<FormField
							control={form.control}
							name="systemPrompt"
							render={({ field }) => (
								<FormItem>
									<div className="flex items-center justify-between">
										<FormLabel>System Prompt (optional)</FormLabel>
										<span className="text-xs text-muted-foreground">
											{field.value.length}/4000
										</span>
									</div>
									<FormControl>
										<Textarea
											{...field}
											rows={4}
											maxLength={4000}
											placeholder="e.g. Explain errors in Turkish and keep commands in English."
										/>
									</FormControl>
									<FormDescription>
										Sent to this provider for log analysis and deployment
										suggestions. Do not include secrets.
									</FormDescription>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name="isEnabled"
							render={({ field }) => (
								<div className="rounded-lg border border-border">
									<SwitchRow
										title="Enabled"
										description="Use this provider for AI features."
										checked={field.value}
										onCheckedChange={field.onChange}
									/>
								</div>
							)}
						/>
					</form>
					<DialogFooter className="sm:justify-between">
						<TestConnectionButton
							apiUrl={apiUrl}
							apiKey={apiKey}
							model={form.watch("model")}
							aiId={aiId}
						/>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								variant="secondary"
								onClick={() => setOpen(false)}
							>
								Cancel
							</Button>
							<Button type="submit" form="hook-form-ai" isLoading={isPending}>
								{!aiId && <Plus />}
								{aiId ? "Save" : "Add provider"}
							</Button>
						</div>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};

function TestConnectionButton({
	apiUrl,
	apiKey,
	model,
	aiId,
}: {
	apiUrl: string;
	apiKey: string;
	model: string;
	aiId?: string;
}) {
	const { mutate, isPending } = api.ai.testConnection.useMutation({
		onSuccess: () => {
			toast.success("Connection successful");
		},
		onError: (error) => {
			toast.error("Connection failed", {
				description: error.message,
			});
		},
	});

	const isDisabled = !apiUrl || !model;

	return (
		<Button
			type="button"
			variant="outline"
			isLoading={isPending}
			disabled={isDisabled}
			onClick={() =>
				mutate({ apiUrl, apiKey, model, ...(aiId ? { aiId } : {}) })
			}
		>
			<PlugZap />
			Test connection
		</Button>
	);
}
