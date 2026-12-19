import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import copy from "copy-to-clipboard";
import { Check, ChevronRight, Copy, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { API_KEY_NAME_MAX_LENGTH, apiKeyNameSchema } from "~/lib/api-keys";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

const formSchema = z.object({
	name: apiKeyNameSchema,
	prefix: z.string().optional(),
	expiresIn: z.number().nullable(),
	organizationId: z.string().min(1, "Organization is required"),
	rateLimitEnabled: z.boolean().optional(),
	rateLimitTimeWindow: z.number().nullable(),
	rateLimitMax: z.number().nullable(),
	remaining: z.number().nullable().optional(),
	refillAmount: z.number().nullable().optional(),
	refillInterval: z.number().nullable().optional(),
});

type FormValues = z.infer<typeof formSchema>;

const EXPIRATION_OPTIONS = [
	{ label: "Never", value: "0" },
	{ label: "1 day", value: String(60 * 60 * 24) },
	{ label: "7 days", value: String(60 * 60 * 24 * 7) },
	{ label: "30 days", value: String(60 * 60 * 24 * 30) },
	{ label: "90 days", value: String(60 * 60 * 24 * 90) },
	{ label: "1 year", value: String(60 * 60 * 24 * 365) },
];

const TIME_WINDOW_OPTIONS = [
	{ label: "1 minute", value: String(60 * 1000) },
	{ label: "5 minutes", value: String(5 * 60 * 1000) },
	{ label: "15 minutes", value: String(15 * 60 * 1000) },
	{ label: "30 minutes", value: String(30 * 60 * 1000) },
	{ label: "1 hour", value: String(60 * 60 * 1000) },
	{ label: "1 day", value: String(24 * 60 * 60 * 1000) },
];

const REFILL_INTERVAL_OPTIONS = [
	{ label: "1 hour", value: String(60 * 60 * 1000) },
	{ label: "6 hours", value: String(6 * 60 * 60 * 1000) },
	{ label: "12 hours", value: String(12 * 60 * 60 * 1000) },
	{ label: "1 day", value: String(24 * 60 * 60 * 1000) },
	{ label: "7 days", value: String(7 * 24 * 60 * 60 * 1000) },
	{ label: "30 days", value: String(30 * 24 * 60 * 60 * 1000) },
];

const toNumber = (value: string) => (value ? Number.parseInt(value, 10) : null);

type ApiKey = NonNullable<
	RouterOutputs["user"]["get"]
>["user"]["apiKeys"][number];

export const AddApiKey = ({ apiKey }: { apiKey?: ApiKey }) => {
	const [open, setOpen] = useState(false);
	const [showSuccessModal, setShowSuccessModal] = useState(false);
	const [newApiKey, setNewApiKey] = useState("");
	const [copied, setCopied] = useState(false);
	const { refetch } = api.user.get.useQuery();
	const { data: organizations } = api.organization.all.useQuery();
	const createApiKey = api.user.createApiKey.useMutation({
		onSuccess: (data) => {
			if (!data) return;

			setNewApiKey(data.key);
			setOpen(false);
			setCopied(false);
			setShowSuccessModal(true);
			form.reset();
			void refetch();
		},
		onError: () => {
			toast.error("Failed to generate API key");
		},
	});

	const update = api.user.updateApiKey.useMutation({
		onSuccess: async () => {
			setOpen(false);
			toast.success("API key updated");
			await refetch();
		},
		onError: (error) => {
			toast.error(error.message);
		},
	});
	const form = useForm<FormValues>({
		resolver: zodResolver(formSchema),
		defaultValues: {
			name: "",
			prefix: "",
			expiresIn: null,
			organizationId: "",
			rateLimitEnabled: false,
			rateLimitTimeWindow: null,
			rateLimitMax: null,
			remaining: null,
			refillAmount: null,
			refillInterval: null,
		},
	});

	const rateLimitEnabled = form.watch("rateLimitEnabled");
	const [showLimits, setShowLimits] = useState(false);
	const { data: activeOrganization } = api.organization.active.useQuery();

	useEffect(() => {
		if (
			!apiKey &&
			open &&
			activeOrganization &&
			!form.getValues("organizationId")
		) {
			form.setValue("organizationId", activeOrganization.id);
		}
	}, [open, activeOrganization, form, apiKey]);
	const { data: isCloud } = api.settings.isCloud.useQuery();

	const { dirtyFields: dirty, isDirty } = form.formState;
	const onSubmit = async (values: FormValues) => {
		if (apiKey) {
			if (dirty.refillInterval && !values.refillAmount && !dirty.refillAmount) {
				form.setError("refillAmount", { message: "Enter a refill amount" });
				return;
			}
			if (dirty.refillAmount && values.refillAmount && !values.refillInterval) {
				form.setError("refillInterval", { message: "Select an interval" });
				return;
			}
			update.mutate({
				apiKeyId: apiKey.id,
				...(dirty.name && { name: values.name }),
				...(dirty.expiresIn && {
					expiresAt: values.expiresIn
						? new Date(Date.now() + values.expiresIn * 1000)
						: null,
				}),
				...(dirty.rateLimitEnabled && {
					rateLimitEnabled: values.rateLimitEnabled,
				}),
				...((dirty.rateLimitMax ||
					(dirty.rateLimitEnabled && values.rateLimitEnabled)) && {
					rateLimitMax: values.rateLimitMax ?? 100,
				}),
				...((dirty.rateLimitTimeWindow ||
					(dirty.rateLimitEnabled && values.rateLimitEnabled)) && {
					rateLimitTimeWindow: values.rateLimitTimeWindow ?? 60000,
				}),
				...(dirty.remaining && { remaining: values.remaining }),
				...(dirty.refillAmount && {
					refillAmount: values.refillAmount,
					refillInterval: values.refillAmount ? values.refillInterval : null,
				}),
				...(dirty.refillInterval &&
					values.refillAmount && { refillInterval: values.refillInterval }),
			});
			return;
		}
		createApiKey.mutate({
			name: values.name,
			expiresIn: values.expiresIn || undefined,
			prefix: values.prefix || undefined,
			metadata: {
				organizationId: values.organizationId,
			},
			// Rate limiting
			rateLimitEnabled: values.rateLimitEnabled,
			rateLimitTimeWindow: values.rateLimitTimeWindow || undefined,
			rateLimitMax: values.rateLimitMax || undefined,
			// Request limiting
			remaining: values.remaining || undefined,
			refillAmount: values.refillAmount || undefined,
			refillInterval: values.refillInterval || undefined,
		});
	};

	return (
		<>
			<Dialog
				open={open}
				onOpenChange={(next) => {
					if (next && apiKey)
						form.reset({
							name: apiKey.name ?? "",
							organizationId: "unchanged",
							expiresIn: null,
							rateLimitEnabled: apiKey.rateLimitEnabled ?? false,
							rateLimitMax: apiKey.rateLimitMax ?? 100,
							rateLimitTimeWindow: apiKey.rateLimitTimeWindow ?? 60000,
							remaining: apiKey.remaining,
							refillAmount: apiKey.refillAmount,
							refillInterval: apiKey.refillInterval,
						});
					setOpen(next);
				}}
			>
				<DialogTrigger asChild>
					{apiKey ? (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={`Edit ${apiKey.name}`}
						>
							<Pencil className="size-4" />
						</Button>
					) : (
						<Button size="xs">
							<Plus className="size-3.5" />
							Add API key
						</Button>
					)}
				</DialogTrigger>
				<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
					<DialogHeader>
						<DialogTitle>{apiKey ? "Edit API key" : "Add API key"}</DialogTitle>
					</DialogHeader>
					<Form {...form}>
						<form
							onSubmit={form.handleSubmit(onSubmit)}
							className="flex flex-col gap-4"
						>
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input
												placeholder="e.g. GitHub Actions"
												maxLength={API_KEY_NAME_MAX_LENGTH}
												autoFocus
												{...field}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<div className="grid gap-4 sm:grid-cols-2">
								{!apiKey && (
									<FormField
										control={form.control}
										name="prefix"
										render={({ field }) => (
											<FormItem>
												<FormLabel>
													Prefix{" "}
													<span className="font-normal text-muted-foreground">
														(optional)
													</span>
												</FormLabel>
												<FormControl>
													<Input placeholder="my_app" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								)}
								<FormField
									control={form.control}
									name="expiresIn"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Expires</FormLabel>
											<Select
												value={
													field.value?.toString() ?? (apiKey ? "keep" : "0")
												}
												onValueChange={(value) =>
													field.onChange(
														value === "keep"
															? null
															: Number.parseInt(value, 10),
													)
												}
											>
												<FormControl>
													<SelectTrigger>
														<SelectValue />
													</SelectTrigger>
												</FormControl>
												<SelectContent>
													{apiKey && (
														<SelectItem value="keep">
															Keep{" "}
															{apiKey.expiresAt
																? new Date(
																		apiKey.expiresAt,
																	).toLocaleDateString()
																: "no expiry"}
														</SelectItem>
													)}
													{EXPIRATION_OPTIONS.map((option) => (
														<SelectItem key={option.value} value={option.value}>
															{option.label}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
											<FormMessage />
										</FormItem>
									)}
								/>
							</div>
							{!apiKey && organizations && organizations.length > 1 && (
								<FormField
									control={form.control}
									name="organizationId"
									render={({ field }) => (
										<FormItem>
											<FormLabel>Organization</FormLabel>
											<Select
												value={field.value}
												onValueChange={field.onChange}
											>
												<FormControl>
													<SelectTrigger>
														<SelectValue placeholder="Select organization" />
													</SelectTrigger>
												</FormControl>
												<SelectContent>
													{organizations.map((org) => (
														<SelectItem key={org.id} value={org.id}>
															{org.name}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
											<FormMessage />
										</FormItem>
									)}
								/>
							)}

							<div className="border-t pt-3">
								<button
									type="button"
									onClick={() => setShowLimits(!showLimits)}
									aria-expanded={showLimits}
									className="flex w-full items-center gap-1.5 text-left text-sm font-medium text-muted-foreground hover:text-foreground"
								>
									<ChevronRight
										className={cn(
											"size-4 transition-transform",
											showLimits && "rotate-90",
										)}
									/>
									Advanced limits
									<span className="font-normal">· optional</span>
								</button>
							</div>

							{showLimits && (
								<div className="flex flex-col gap-5">
									<div className="flex flex-col gap-3">
										{isCloud ? (
											<div className="flex flex-col gap-0.5">
												<span className="text-sm font-medium">Rate limit</span>
												<span className="text-sm text-muted-foreground">
													API keys are limited to 300 requests per minute.
												</span>
											</div>
										) : (
											<FormField
												control={form.control}
												name="rateLimitEnabled"
												render={({ field }) => (
													<FormItem className="flex flex-row items-center justify-between gap-4">
														<div className="flex flex-col gap-0.5">
															<FormLabel>Rate limit</FormLabel>
															<FormDescription>
																Cap requests within a time window.
															</FormDescription>
														</div>
														<FormControl>
															<Switch
																checked={field.value}
																onCheckedChange={field.onChange}
															/>
														</FormControl>
													</FormItem>
												)}
											/>
										)}
										{!isCloud && rateLimitEnabled && (
											<div className="grid gap-4 sm:grid-cols-2">
												<FormField
													control={form.control}
													name="rateLimitMax"
													render={({ field }) => (
														<FormItem>
															<FormLabel>Max requests</FormLabel>
															<FormControl>
																<Input
																	type="number"
																	placeholder="100"
																	value={field.value?.toString() ?? ""}
																	onChange={(e) =>
																		field.onChange(toNumber(e.target.value))
																	}
																/>
															</FormControl>
															<FormMessage />
														</FormItem>
													)}
												/>
												<FormField
													control={form.control}
													name="rateLimitTimeWindow"
													render={({ field }) => (
														<FormItem>
															<FormLabel>Per</FormLabel>
															<Select
																value={field.value?.toString()}
																onValueChange={(value) =>
																	field.onChange(Number.parseInt(value, 10))
																}
															>
																<FormControl>
																	<SelectTrigger>
																		<SelectValue placeholder="Time window" />
																	</SelectTrigger>
																</FormControl>
																<SelectContent>
																	{TIME_WINDOW_OPTIONS.map((option) => (
																		<SelectItem
																			key={option.value}
																			value={option.value}
																		>
																			{option.label}
																		</SelectItem>
																	))}
																</SelectContent>
															</Select>
															<FormMessage />
														</FormItem>
													)}
												/>
											</div>
										)}
									</div>

									<div className="flex flex-col gap-3">
										<div className="flex flex-col gap-0.5">
											<span className="text-sm font-medium">Usage quota</span>
											<span className="text-sm text-muted-foreground">
												Total requests allowed, optionally refilled over time.
												Leave empty for unlimited.
											</span>
										</div>
										<div className="grid gap-4 sm:grid-cols-3">
											<FormField
												control={form.control}
												name="remaining"
												render={({ field }) => (
													<FormItem>
														<FormLabel>
															{apiKey ? "Remaining" : "Total"}
														</FormLabel>
														<FormControl>
															<Input
																type="number"
																placeholder="Unlimited"
																value={field.value?.toString() ?? ""}
																onChange={(e) =>
																	field.onChange(toNumber(e.target.value))
																}
															/>
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name="refillAmount"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Refill</FormLabel>
														<FormControl>
															<Input
																type="number"
																placeholder="0"
																value={field.value?.toString() ?? ""}
																onChange={(e) =>
																	field.onChange(toNumber(e.target.value))
																}
															/>
														</FormControl>
														<FormMessage />
													</FormItem>
												)}
											/>
											<FormField
												control={form.control}
												name="refillInterval"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Every</FormLabel>
														<Select
															value={field.value?.toString()}
															onValueChange={(value) =>
																field.onChange(Number.parseInt(value, 10))
															}
														>
															<FormControl>
																<SelectTrigger>
																	<SelectValue placeholder="Interval" />
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																{REFILL_INTERVAL_OPTIONS.map((option) => (
																	<SelectItem
																		key={option.value}
																		value={option.value}
																	>
																		{option.label}
																	</SelectItem>
																))}
															</SelectContent>
														</Select>
														<FormMessage />
													</FormItem>
												)}
											/>
										</div>
									</div>
								</div>
							)}

							<div className="flex justify-end gap-2 border-t pt-4">
								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setOpen(false)}
								>
									Cancel
								</Button>
								<Button
									type="submit"
									size="sm"
									disabled={!!apiKey && !isDirty}
									isLoading={createApiKey.isPending || update.isPending}
								>
									{apiKey ? (
										"Save changes"
									) : (
										<>
											<Plus />
											Create key
										</>
									)}
								</Button>
							</div>
						</form>
					</Form>
				</DialogContent>
			</Dialog>

			<Dialog open={showSuccessModal} onOpenChange={setShowSuccessModal}>
				<DialogContent className="sm:max-w-lg">
					<DialogHeader>
						<DialogTitle>Save your API key</DialogTitle>
						<DialogDescription>
							This is the only time it will be shown. Store it somewhere safe.
						</DialogDescription>
					</DialogHeader>
					<div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3">
						<code className="min-w-0 flex-1 select-all break-all font-mono text-[13px] leading-relaxed">
							{newApiKey}
						</code>
						<Button
							variant="ghost"
							size="icon"
							className="size-7 shrink-0"
							aria-label="Copy API key"
							onClick={() => {
								copy(newApiKey);
								setCopied(true);
								toast.success("API key copied");
							}}
						>
							{copied ? (
								<Check className="size-3.5" />
							) : (
								<Copy className="size-3.5" />
							)}
						</Button>
					</div>
					<div className="flex justify-end">
						<Button size="sm" onClick={() => setShowSuccessModal(false)}>
							<Check />
							Done
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</>
	);
};
