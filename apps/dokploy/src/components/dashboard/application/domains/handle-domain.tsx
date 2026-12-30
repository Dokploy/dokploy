import {
	INVALID_HOSTNAME_MESSAGE,
	VALID_HOSTNAME_REGEX,
} from "@dokploy/server/utils/hostname-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import {
	ChevronRight,
	DatabaseZap,
	Dices,
	Plus,
	RefreshCw,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import z from "zod";
import { BillingLink } from "~/components/shared/alert-block";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogDescription,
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
import { Input, NumberInput } from "~/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { api } from "~/utils/api";
import { showCertificateConflictsHint } from "../../settings/servers/actions/fix-certificate-conflicts";
import { SwitchRow } from "../schedules/schedule-fields";
import { COMPOSE_REDEPLOY_TOAST } from "./redeploy-hint";

export type CacheType = "fetch" | "cache";

const accessRuleFormSchema = z
	.object({
		ruleId: z.string().optional(),
		enabled: z.boolean().optional(),
		name: z.string().optional(),
		priority: z.number().int().min(1).max(1000).optional(),
		path: z.string().optional(),
		pathType: z.enum(["exact", "prefix", "regexp"]).optional(),
		matcherExpression: z.string().optional(),
		basicAuthUsername: z.string().optional(),
		basicAuthPassword: z.string().optional(),
		basicAuthConfigured: z.boolean().optional(),
		ipAllowList: z.array(z.string()).optional(),
		ipStrategyDepth: z.number().int().min(0).optional(),
		excludedIPs: z.array(z.string()).optional(),
	})
	.superRefine((input, ctx) => {
		if (input.path?.includes("`")) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["path"],
				message: "Rule path must not contain backticks",
			});
		}

		if (
			input.path &&
			input.pathType !== "regexp" &&
			input.path !== "/" &&
			!input.path.startsWith("/")
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["path"],
				message: "Rule path must start with '/'",
			});
		}

		if (input.pathType === "regexp" && input.path) {
			try {
				new RegExp(input.path);
			} catch {
				ctx.addIssue({
					code: z.ZodIssueCode.custom,
					path: ["path"],
					message: "Rule path must be a valid regular expression",
				});
			}
		}

		const hasBasicAuth =
			!!input.basicAuthUsername?.trim() || !!input.basicAuthPassword?.trim();
		const hasConfiguredBasicAuth =
			!!input.basicAuthUsername?.trim() && input.basicAuthConfigured === true;
		const hasIpAllowList = (input.ipAllowList || []).length > 0;

		if (hasBasicAuth && !input.basicAuthUsername?.trim()) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["basicAuthUsername"],
				message: "Username is required when basic auth is enabled",
			});
		}

		if (
			hasBasicAuth &&
			!input.basicAuthPassword?.trim() &&
			!hasConfiguredBasicAuth
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["basicAuthPassword"],
				message: "Password is required when basic auth is enabled",
			});
		}

		if (!hasBasicAuth && !hasConfiguredBasicAuth && !hasIpAllowList) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["basicAuthUsername"],
				message: "Add basic auth and/or IP allow list",
			});
		}
	});

type DomainAccessRule = z.infer<typeof accessRuleFormSchema>;

export const domain = z
	.object({
		host: z
			.string()
			.min(1, { message: "Add a hostname" })
			.refine((val) => val === val.trim(), {
				message: "Domain name cannot have leading or trailing spaces",
			})
			.transform((val) => val.trim())
			.refine((val) => VALID_HOSTNAME_REGEX.test(val), {
				message: INVALID_HOSTNAME_MESSAGE,
			}),
		path: z.string().min(1).optional(),
		internalPath: z.string().optional(),
		stripPath: z.boolean().optional(),
		port: z
			.number()
			.min(1, { message: "Port must be at least 1" })
			.max(65535, { message: "Port must be 65535 or below" })
			.optional(),
		useCustomEntrypoint: z.boolean(),
		customEntrypoint: z.string().optional(),
		https: z.boolean().optional(),
		certificateType: z.enum(["letsencrypt", "none", "custom"]).optional(),
		customCertResolver: z.string().optional(),
		serviceName: z.string().optional(),
		domainType: z.enum(["application", "compose", "preview"]).optional(),
		middlewares: z.array(z.string()).optional(),
		accessRules: z.array(accessRuleFormSchema).optional(),
	})
	.superRefine((input, ctx) => {
		if (input.https && !input.certificateType) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["certificateType"],
				message: "Required",
			});
		}

		if (input.certificateType === "custom" && !input.customCertResolver) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["customCertResolver"],
				message: "Required",
			});
		}

		if (input.domainType === "compose" && !input.serviceName) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["serviceName"],
				message: "Required",
			});
		}

		// Validate stripPath requires a valid path
		if (input.stripPath && (!input.path || input.path === "/")) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["stripPath"],
				message:
					"Strip path can only be enabled when a path other than '/' is specified",
			});
		}

		// Validate internalPath starts with /
		if (
			input.internalPath &&
			input.internalPath !== "/" &&
			!input.internalPath.startsWith("/")
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["internalPath"],
				message: "Internal path must start with '/'",
			});
		}

		if (input.useCustomEntrypoint && !input.customEntrypoint) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["customEntrypoint"],
				message: "Custom entry point must be specified",
			});
		}
	});

type Domain = z.infer<typeof domain>;

interface Props {
	id: string;
	type: "application" | "compose";
	domainId?: string;
	children: React.ReactNode;
}

export const AddDomain = ({ id, type, domainId = "", children }: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	const [cacheType, setCacheType] = useState<CacheType>("cache");
	const [isManualInput, setIsManualInput] = useState(false);

	const utils = api.useUtils();
	const { data, refetch } = api.domain.one.useQuery(
		{
			domainId,
		},
		{
			enabled: isOpen && !!domainId,
		},
	);

	const { data: application } =
		type === "application"
			? api.application.one.useQuery(
					{
						applicationId: id,
					},
					{
						enabled: isOpen && !!id,
					},
				)
			: api.compose.one.useQuery(
					{
						composeId: id,
					},
					{
						enabled: isOpen && !!id,
					},
				);

	const { mutateAsync, isError, error, isPending } = domainId
		? api.domain.update.useMutation()
		: api.domain.create.useMutation();

	const { mutateAsync: generateDomain, isPending: isLoadingGenerate } =
		api.domain.generateDomain.useMutation();

	const { data: domainRestriction, isPending: restrictionPending } =
		api.domain.restriction.useQuery(undefined, { enabled: isOpen });

	const { data: canGenerateTraefikMeDomains } =
		api.domain.canGenerateTraefikMeDomains.useQuery(
			{
				serverId: application?.serverId || "",
			},
			{
				enabled: isOpen,
			},
		);

	const {
		data: services,
		isFetching: isLoadingServices,
		error: errorServices,
		refetch: refetchServices,
	} = api.compose.loadServices.useQuery(
		{
			composeId: id,
			type: cacheType,
		},
		{
			retry: false,
			refetchOnWindowFocus: false,
			enabled: isOpen && type === "compose" && !!id,
		},
	);

	const form = useForm<Domain>({
		resolver: zodResolver(domain),
		defaultValues: {
			host: "",
			path: undefined,
			internalPath: undefined,
			stripPath: false,
			port: undefined,
			useCustomEntrypoint: false,
			customEntrypoint: undefined,
			https: false,
			certificateType: undefined,
			customCertResolver: undefined,
			serviceName: undefined,
			domainType: type,
			middlewares: [],
			accessRules: [],
		},
		mode: "onChange",
	});

	const [accessRulesOpen, setAccessRulesOpen] = useState(false);
	const { fields, append, remove } = useFieldArray({
		control: form.control,
		name: "accessRules",
	});

	const certificateType = form.watch("certificateType");
	const useCustomEntrypoint = form.watch("useCustomEntrypoint");
	const https = form.watch("https");
	const domainType = form.watch("domainType");
	const host = form.watch("host");
	const isTraefikMeDomain = host?.includes("sslip.io") || false;

	useEffect(() => {
		if (data) {
			form.reset({
				...data,
				/* Convert null to undefined */
				path: data?.path || undefined,
				internalPath: data?.internalPath || undefined,
				stripPath: data?.stripPath || false,
				port: data?.port || undefined,
				useCustomEntrypoint: !!data.customEntrypoint,
				customEntrypoint: data.customEntrypoint || undefined,
				certificateType: data?.certificateType || undefined,
				customCertResolver: data?.customCertResolver || undefined,
				serviceName: data?.serviceName || undefined,
				domainType: data?.domainType || type,
				middlewares: data?.middlewares || [],
				accessRules:
					data?.accessRules?.map((rule) => ({
						...rule,
						basicAuthPassword: "",
						basicAuthConfigured: !!rule.basicAuthConfigured,
					})) || [],
			});
		}

		if (!domainId) {
			form.reset({
				host: "",
				path: undefined,
				internalPath: undefined,
				stripPath: false,
				port: undefined,
				useCustomEntrypoint: false,
				customEntrypoint: undefined,
				https: false,
				certificateType: undefined,
				customCertResolver: undefined,
				domainType: type,
				middlewares: [],
				accessRules: [],
			});
		}
	}, [form, data, isOpen, domainId]);

	useEffect(() => {
		if (
			isOpen &&
			!domainId &&
			domainRestriction?.requireHttps &&
			!form.getFieldState("https").isDirty
		) {
			form.setValue("https", true);
			form.setValue("certificateType", "letsencrypt");
		}
	}, [form, isOpen, domainId, domainRestriction]);

	const addAccessRule = () => {
		append({
			enabled: true,
			name: "",
			priority: 100,
			path: "/",
			pathType: "prefix",
			matcherExpression: "",
			basicAuthUsername: "",
			basicAuthPassword: "",
			basicAuthConfigured: false,
			ipAllowList: [],
			ipStrategyDepth: undefined,
			excludedIPs: [],
		});
	};

	const updateListField = (
		index: number,
		fieldName: "ipAllowList" | "excludedIPs",
		value: string,
	) => {
		const items = value
			.split(/\r?\n|,/)
			.map((item) => item.trim())
			.filter(Boolean);
		form.setValue(`accessRules.${index}.${fieldName}`, items, {
			shouldDirty: true,
			shouldValidate: true,
		});
	};

	// Separate effect for handling custom cert resolver validation
	useEffect(() => {
		if (certificateType === "custom") {
			form.trigger("customCertResolver");
		}
	}, [certificateType, form]);

	const dictionary = {
		success: domainId ? "Domain Updated" : "Domain Created",
		error: domainId ? "Error updating the domain" : "Error creating the domain",
	};

	const onSubmit = async (data: Domain) => {
		await mutateAsync({
			domainId,
			...(data.domainType === "application" && {
				applicationId: id,
			}),
			...(data.domainType === "compose" && {
				composeId: id,
			}),
			...data,
			customEntrypoint: data.useCustomEntrypoint ? data.customEntrypoint : null,
		})
			.then(async (result) => {
				toast.success(
					dictionary.success,
					data.domainType === "compose"
						? { description: COMPOSE_REDEPLOY_TOAST }
						: undefined,
				);
				showCertificateConflictsHint(result.certificateConflicts);

				if (data.domainType === "application") {
					await utils.domain.byApplicationId.invalidate({
						applicationId: id,
					});
					await utils.application.readTraefikConfig.invalidate({
						applicationId: id,
					});
				} else if (data.domainType === "compose") {
					await utils.domain.byComposeId.invalidate({
						composeId: id,
					});
				}

				await utils.environment.one.invalidate();
				if (domainId) {
					refetch();
				}
				setIsOpen(false);
			})
			.catch((e) => {
				console.log(e);
				toast.error(dictionary.error);
			});
	};

	const renderAccessRuleCard = (
		field: { id: string } & DomainAccessRule,
		index: number,
	) => (
		<div key={field.id} className="border rounded-lg p-4 space-y-4">
			<div className="flex items-center justify-between gap-4">
				<div>
					<p className="font-medium">Rule {index + 1}</p>
					<p className="text-sm text-muted-foreground">
						Match path and apply basic auth and/or IP allow list.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<FormField
						control={form.control}
						name={`accessRules.${index}.enabled`}
						render={({ field }) => (
							<Switch
								checked={field.value ?? true}
								onCheckedChange={field.onChange}
							/>
						)}
					/>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						onClick={() => remove(index)}
					>
						<X className="size-4" />
					</Button>
				</div>
			</div>

			<div className="grid md:grid-cols-2 gap-4">
				<FormField
					control={form.control}
					name={`accessRules.${index}.name`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Name</FormLabel>
							<FormControl>
								<Input
									placeholder="Admin area"
									{...field}
									value={field.value || ""}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<FormField
					control={form.control}
					name={`accessRules.${index}.priority`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Priority</FormLabel>
							<FormControl>
								<NumberInput placeholder="100" {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
			</div>

			<div className="grid md:grid-cols-2 gap-4">
				<FormField
					control={form.control}
					name={`accessRules.${index}.pathType`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Path Match</FormLabel>
							<Select
								onValueChange={field.onChange}
								value={field.value || "prefix"}
							>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder="Select path match" />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									<SelectItem value="prefix">Prefix</SelectItem>
									<SelectItem value="exact">Exact</SelectItem>
									<SelectItem value="regexp">Regex</SelectItem>
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>
				<FormField
					control={form.control}
					name={`accessRules.${index}.path`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Path</FormLabel>
							<FormControl>
								<Input
									placeholder={
										form.watch(`accessRules.${index}.pathType`) === "regexp"
											? "^/admin(/.*)?$"
											: "/admin"
									}
									{...field}
									value={field.value || ""}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
			</div>

			<FormField
				control={form.control}
				name={`accessRules.${index}.matcherExpression`}
				render={({ field }) => (
					<FormItem>
						<FormLabel>Advanced Matchers</FormLabel>
						<FormDescription>
							Optional Traefik matcher expression. Example:
							ClientIP(`10.0.0.0/8`) || Method(`POST`)
						</FormDescription>
						<FormControl>
							<Input
								placeholder="ClientIP(`10.0.0.0/8`)"
								{...field}
								value={field.value || ""}
							/>
						</FormControl>
						<FormMessage />
					</FormItem>
				)}
			/>

			<div className="grid md:grid-cols-2 gap-4">
				<FormField
					control={form.control}
					name={`accessRules.${index}.basicAuthUsername`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Basic Auth Username</FormLabel>
							{form.watch(`accessRules.${index}.basicAuthConfigured`) && (
								<FormDescription>
									Password already configured. Enter new password only if you
									want to rotate it.
								</FormDescription>
							)}
							<FormControl>
								<Input
									placeholder="admin"
									{...field}
									value={field.value || ""}
									onChange={(event) => {
										field.onChange(event);
										form.setValue(
											`accessRules.${index}.basicAuthConfigured`,
											!!event.target.value &&
												!!form.getValues(
													`accessRules.${index}.basicAuthConfigured`,
												),
										);
									}}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<FormField
					control={form.control}
					name={`accessRules.${index}.basicAuthPassword`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>Basic Auth Password</FormLabel>
							<FormDescription>
								Leave empty to keep existing password.
							</FormDescription>
							<FormControl>
								<Input
									type="password"
									placeholder="••••••••"
									{...field}
									value={field.value || ""}
									onChange={(event) => {
										field.onChange(event);
										if (event.target.value) {
											form.setValue(
												`accessRules.${index}.basicAuthConfigured`,
												true,
											);
										}
									}}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
			</div>

			<div className="grid md:grid-cols-2 gap-4">
				<FormField
					control={form.control}
					name={`accessRules.${index}.ipAllowList`}
					render={({ field }) => (
						<FormItem>
							<FormLabel>IP Allow List</FormLabel>
							<FormDescription>
								One CIDR or IP per line. Example: 192.168.1.0/24
							</FormDescription>
							<FormControl>
								<Textarea
									rows={4}
									value={(field.value || []).join("\n")}
									onChange={(event) =>
										updateListField(index, "ipAllowList", event.target.value)
									}
									placeholder={"192.168.1.0/24\n10.0.0.5/32"}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<div className="space-y-4">
					<FormField
						control={form.control}
						name={`accessRules.${index}.ipStrategyDepth`}
						render={({ field }) => (
							<FormItem>
								<FormLabel>IP Strategy Depth</FormLabel>
								<FormDescription>
									Use forwarded IP depth when behind proxy.
								</FormDescription>
								<FormControl>
									<NumberInput placeholder="0" {...field} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name={`accessRules.${index}.excludedIPs`}
						render={({ field }) => (
							<FormItem>
								<FormLabel>Excluded Proxy IPs</FormLabel>
								<FormControl>
									<Textarea
										rows={3}
										value={(field.value || []).join("\n")}
										onChange={(event) =>
											updateListField(index, "excludedIPs", event.target.value)
										}
										placeholder={"10.0.0.1\n10.0.0.2"}
									/>
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>
			</div>
		</div>
	);
	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>{domainId ? "Edit domain" : "Add domain"}</DialogTitle>
					{type === "compose" && (
						<DialogDescription>
							Redeploy the compose to apply changes.
						</DialogDescription>
					)}
				</DialogHeader>

				<Form {...form}>
					<form
						id="hook-form"
						onSubmit={form.handleSubmit(onSubmit)}
						className="flex flex-col gap-4"
					>
						{domainType === "compose" && (
							<div className="flex flex-col gap-2">
								{errorServices && (
									<p className="text-xs text-yellow-600 dark:text-yellow-500 wrap-anywhere">
										{errorServices?.message}
									</p>
								)}
								<FormField
									control={form.control}
									name="serviceName"
									render={({ field }) => (
										<FormItem className="w-full">
											<FormLabel>Service</FormLabel>
											<div className="flex gap-2">
												{isManualInput ? (
													<FormControl>
														<Input
															placeholder="Enter service name manually"
															{...field}
															className="w-full"
														/>
													</FormControl>
												) : (
													<Select
														onValueChange={field.onChange}
														value={field.value || ""}
													>
														<FormControl>
															<SelectTrigger className="min-w-0">
																<SelectValue placeholder="Select a service name" />
															</SelectTrigger>
														</FormControl>

														<SelectContent>
															{services?.map((service, index) => (
																<SelectItem
																	value={service}
																	key={`${service}-${index}`}
																>
																	{service}
																</SelectItem>
															))}
															{!services?.length && (
																<SelectItem value="none" disabled>
																	Empty
																</SelectItem>
															)}
														</SelectContent>
													</Select>
												)}
												{!isManualInput && (
													<>
														<TooltipProvider delayDuration={0}>
															<Tooltip>
																<TooltipTrigger asChild>
																	<Button
																		variant="secondary"
																		type="button"
																		isLoading={isLoadingServices}
																		onClick={() => {
																			if (cacheType === "fetch") {
																				refetchServices();
																			} else {
																				setCacheType("fetch");
																			}
																		}}
																	>
																		<RefreshCw className="size-4 text-muted-foreground" />
																	</Button>
																</TooltipTrigger>
																<TooltipContent
																	side="left"
																	sideOffset={5}
																	className="max-w-40"
																>
																	<p>
																		Fetch: Will clone the repository and load
																		the services
																	</p>
																</TooltipContent>
															</Tooltip>
														</TooltipProvider>
														<TooltipProvider delayDuration={0}>
															<Tooltip>
																<TooltipTrigger asChild>
																	<Button
																		variant="secondary"
																		type="button"
																		isLoading={isLoadingServices}
																		onClick={() => {
																			if (cacheType === "cache") {
																				refetchServices();
																			} else {
																				setCacheType("cache");
																			}
																		}}
																	>
																		<DatabaseZap className="size-4 text-muted-foreground" />
																	</Button>
																</TooltipTrigger>
																<TooltipContent
																	side="left"
																	sideOffset={5}
																	className="max-w-40"
																>
																	<p>
																		Cache: If you previously deployed this
																		compose, it will read the services from the
																		last deployment/fetch from the repository
																	</p>
																</TooltipContent>
															</Tooltip>
														</TooltipProvider>
													</>
												)}
												<TooltipProvider delayDuration={0}>
													<Tooltip>
														<TooltipTrigger asChild>
															<Button
																variant="secondary"
																type="button"
																onClick={() => {
																	setIsManualInput(!isManualInput);
																	if (!isManualInput) {
																		field.onChange("");
																	}
																}}
															>
																{isManualInput ? (
																	<RefreshCw className="size-4 text-muted-foreground" />
																) : (
																	<span className="text-xs text-muted-foreground">
																		Manual
																	</span>
																)}
															</Button>
														</TooltipTrigger>
														<TooltipContent
															side="left"
															sideOffset={5}
															className="max-w-40"
														>
															<p>
																{isManualInput
																	? "Switch to service selection"
																	: "Enter service name manually"}
															</p>
														</TooltipContent>
													</Tooltip>
												</TooltipProvider>
											</div>

											<FormMessage />
										</FormItem>
									)}
								/>
							</div>
						)}
						<FormField
							control={form.control}
							name="host"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Host</FormLabel>
									<div className="flex gap-2">
										<FormControl>
											<Input placeholder="api.dokploy.com" {...field} />
										</FormControl>
										{!restrictionPending && !domainRestriction && (
											<TooltipProvider delayDuration={0}>
												<Tooltip>
													<TooltipTrigger asChild>
														<Button
															variant="outline"
															size="icon"
															type="button"
															className="shrink-0"
															isLoading={isLoadingGenerate}
															onClick={() => {
																generateDomain({
																	appName: application?.appName || "",
																	serverId: application?.serverId || "",
																})
																	.then((domain) => field.onChange(domain))
																	.catch((err) => toast.error(err.message));
															}}
														>
															<Dices className="size-4 text-muted-foreground" />
														</Button>
													</TooltipTrigger>
													<TooltipContent side="left">
														Generate sslip.io domain
													</TooltipContent>
												</Tooltip>
											</TooltipProvider>
										)}
									</div>
									{!canGenerateTraefikMeDomains &&
										field.value.includes("sslip.io") && (
											<p className="text-xs text-yellow-600 dark:text-yellow-500">
												sslip.io needs the server IP set in{" "}
												{application?.serverId
													? "the remote server settings"
													: "Web Server settings"}
												.
											</p>
										)}
									{isTraefikMeDomain && (
										<p className="text-xs text-muted-foreground">
											sslip.io domains are HTTP only.
										</p>
									)}
									{domainRestriction && (
										<p className="text-xs text-muted-foreground">
											Allowed: {domainRestriction.patterns.join(", ")}
											{domainRestriction.requireHttps && " (HTTPS required)"}
										</p>
									)}
									<FormMessage />
								</FormItem>
							)}
						/>

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="path"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Path</FormLabel>
										<FormControl>
											<Input
												placeholder="/"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="port"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Container port</FormLabel>
										<FormControl>
											<NumberInput
												placeholder="3000"
												{...field}
												value={field.value ?? ""}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<div className="rounded-lg border border-border">
							<FormField
								control={form.control}
								name="https"
								render={({ field }) => (
									<SwitchRow
										title="HTTPS"
										description="Serve this domain over TLS"
										checked={!!field.value}
										onCheckedChange={field.onChange}
									/>
								)}
							/>
							{https && (
								<div className="grid gap-4 border-t border-border px-4 py-3 sm:grid-cols-2">
									<FormField
										control={form.control}
										name="certificateType"
										render={({ field }) => (
											<FormItem
												className={
													certificateType === "custom" ? "" : "sm:col-span-2"
												}
											>
												<FormLabel>Certificate</FormLabel>
												<Select
													onValueChange={(value) => {
														field.onChange(value);
														if (value !== "custom") {
															form.setValue("customCertResolver", undefined);
														}
													}}
													value={field.value}
												>
													<FormControl>
														<SelectTrigger>
															<SelectValue placeholder="Select a provider" />
														</SelectTrigger>
													</FormControl>
													<SelectContent>
														<SelectItem value="letsencrypt">
															Let's Encrypt
														</SelectItem>
														<SelectItem value="none">
															Uploaded certificate
														</SelectItem>
														<SelectItem value="custom">
															Custom resolver
														</SelectItem>
													</SelectContent>
												</Select>
												{field.value === "none" && (
													<p className="text-xs text-muted-foreground">
														Uses a matching certificate from{" "}
														<Link
															to="/settings/$section"
															params={{ section: "certificates" }}
															className="text-foreground underline-offset-2 hover:underline"
														>
															Certificates
														</Link>
														.
													</p>
												)}
												<FormMessage />
											</FormItem>
										)}
									/>
									{certificateType === "custom" && (
										<FormField
											control={form.control}
											name="customCertResolver"
											render={({ field }) => (
												<FormItem>
													<FormLabel>Resolver</FormLabel>
													<FormControl>
														<Input
															placeholder="myresolver"
															{...field}
															value={field.value || ""}
															onChange={(e) => {
																field.onChange(e);
																form.trigger("customCertResolver");
															}}
														/>
													</FormControl>
													<FormMessage />
												</FormItem>
											)}
										/>
									)}
								</div>
							)}
						</div>

						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									Internal path, entrypoint, middlewares
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="border-t border-border">
								<div className="grid gap-4 px-4 py-4">
									<FormField
										control={form.control}
										name="internalPath"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Internal path</FormLabel>
												<FormControl>
													<Input
														placeholder="/"
														{...field}
														value={field.value ?? ""}
													/>
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>
								</div>
								<div className="divide-y divide-border border-y border-border">
									<FormField
										control={form.control}
										name="stripPath"
										render={({ field }) => (
											<SwitchRow
												title="Strip path"
												description="Remove the path before forwarding"
												checked={!!field.value}
												onCheckedChange={field.onChange}
											/>
										)}
									/>
									<FormField
										control={form.control}
										name="useCustomEntrypoint"
										render={({ field }) => (
											<SwitchRow
												title="Custom entrypoint"
												description="Defaults to web / websecure"
												checked={field.value}
												onCheckedChange={(checked) => {
													field.onChange(checked);
													if (!checked) {
														form.setValue("customEntrypoint", undefined);
													}
												}}
											/>
										)}
									/>
									{useCustomEntrypoint && (
										<FormField
											control={form.control}
											name="customEntrypoint"
											render={({ field }) => (
												<FormItem className="px-4 py-3">
													<FormControl>
														<Input
															placeholder="Entrypoint name"
															{...field}
															value={field.value ?? ""}
														/>
													</FormControl>
													<FormMessage />
												</FormItem>
											)}
										/>
									)}
								</div>
								<FormField
									control={form.control}
									name="middlewares"
									render={({ field }) => {
										const addMiddleware = (input: HTMLInputElement) => {
											const value = input.value.trim();
											if (value && !field.value?.includes(value)) {
												form.setValue("middlewares", [
													...(field.value || []),
													value,
												]);
											}
											input.value = "";
										};
										return (
											<FormItem className="px-4 py-4">
												<FormLabel>Middlewares</FormLabel>
												<FormControl>
													<Input
														placeholder="rate-limit@file — press Enter to add"
														onKeyDown={(e) => {
															if (e.key === "Enter") {
																e.preventDefault();
																addMiddleware(e.currentTarget);
															}
														}}
														onBlur={(e) => addMiddleware(e.currentTarget)}
													/>
												</FormControl>
												{!!field.value?.length && (
													<div className="flex flex-wrap gap-1.5">
														{field.value.map((name) => (
															<Badge
																key={name}
																variant="secondary"
																className="gap-1"
															>
																{name}
																<button
																	type="button"
																	aria-label={`Remove ${name}`}
																	onClick={() =>
																		form.setValue(
																			"middlewares",
																			(field.value || []).filter(
																				(m) => m !== name,
																			),
																		)
																	}
																>
																	<X className="size-3" />
																</button>
															</Badge>
														))}
													</div>
												)}
												<FormMessage />
											</FormItem>
										);
									}}
								/>
							</CollapsibleContent>
						</Collapsible>

						<Collapsible
							open={accessRulesOpen || !!form.formState.errors.accessRules}
							onOpenChange={setAccessRulesOpen}
							className="rounded-lg border border-border"
						>
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Access rules
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									{fields.length
										? `${fields.length} configured`
										: "Basic auth or IP allow list per path"}
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="flex flex-col gap-4 border-t border-border px-4 py-4">
								{fields.map((field, index) =>
									renderAccessRuleCard(
										field as typeof field & DomainAccessRule,
										index,
									),
								)}
								<Button
									type="button"
									variant="secondary"
									className="self-start"
									onClick={addAccessRule}
								>
									<Plus />
									Add rule
								</Button>
							</CollapsibleContent>
						</Collapsible>

						{isError && (
							<p className="app-error">
								{error?.message}
								<BillingLink message={error?.message} />
							</p>
						)}
					</form>

					<DialogFooter>
						<Button
							variant="secondary"
							type="button"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button isLoading={isPending} form="hook-form" type="submit">
							{!domainId && <Plus />}
							{domainId ? "Save" : "Add domain"}
						</Button>
					</DialogFooter>
				</Form>
			</DialogContent>
		</Dialog>
	);
};
