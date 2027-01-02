import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, FlaskConical, Pencil, Plus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { dnsProviderIcons } from "~/components/icons/dns-provider-icons";
import { Button } from "~/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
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
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

const providerLabels = {
	cloudflare: "Cloudflare",
	route53: "AWS Route53",
	porkbun: "Porkbun",
	infomaniak: "Infomaniak",
	ovh: "OVHcloud",
	hetzner: "Hetzner",
	digitalocean: "DigitalOcean",
	hostinger: "Hostinger",
	parspack: "Parspack",
	namecheap: "Namecheap",
} as const;

const ovhEndpointLabels = {
	"ovh-eu": "OVHcloud Europe",
	"ovh-ca": "OVHcloud Canada",
	"ovh-us": "OVHcloud US",
	"kimsufi-eu": "Kimsufi Europe",
	"kimsufi-ca": "Kimsufi Canada",
	"soyoustart-eu": "So you Start Europe",
	"soyoustart-ca": "So you Start Canada",
} as const;

type ProviderType = keyof typeof providerLabels;

const providerHints: Record<ProviderType, ReactNode> = {
	cloudflare:
		"Use a token scoped to Zone → DNS → Edit, not the Global API Key.",
	route53: (
		<>
			IAM credentials with <code>route53:ListHostedZones</code>,{" "}
			<code>ListResourceRecordSets</code> and{" "}
			<code>ChangeResourceRecordSets</code>.
		</>
	),
	porkbun:
		"Keys from porkbun.com/account/api, with API access enabled on each domain.",
	infomaniak: (
		<>
			Token from manager.infomaniak.com with <code>domain:read</code>,{" "}
			<code>dns:read</code> and <code>dns:write</code>.
		</>
	),
	ovh: (
		<>
			Create all three keys on api.ovh.com/createToken with{" "}
			<code>GET /domain/zone</code> plus GET, POST, PUT and DELETE on{" "}
			<code>/domain/zone/*</code>. The first right must be granted on its own.
		</>
	),
	hetzner:
		"Read & Write token from your Hetzner Console project, under Security → API tokens.",
	digitalocean: (
		<>
			Token from cloud.digitalocean.com/account/api/tokens with the{" "}
			<code>domain</code> create, read, update and delete scopes.
		</>
	),
	hostinger: "Create the token in hPanel → Account → API.",
	parspack: "Parspack API token with access to CDN zones and DNS records.",
	namecheap:
		"Enable API access under Profile → Tools and whitelist the public IPv4 of this server, which is also the client IP.",
};

const DnsProviderSchema = z.object({
	name: z
		.string()
		.min(1, { message: "Name is required" })
		.regex(/^[a-zA-Z0-9_-]+$/, {
			message: "Only letters, numbers, dashes and underscores",
		}),
	providerType: z.enum([
		"cloudflare",
		"route53",
		"porkbun",
		"infomaniak",
		"ovh",
		"hetzner",
		"digitalocean",
		"hostinger",
		"parspack",
		"namecheap",
	]),
	apiToken: z.string(),
	accessKeyId: z.string(),
	secretAccessKey: z.string(),
	apiKey: z.string(),
	secretApiKey: z.string(),
	endpoint: z.enum(
		Object.keys(ovhEndpointLabels) as [
			keyof typeof ovhEndpointLabels,
			...(keyof typeof ovhEndpointLabels)[],
		],
	),
	applicationKey: z.string(),
	applicationSecret: z.string(),
	consumerKey: z.string(),
	clientIp: z.string(),
	apiUser: z.string(),
	zone: z.string(),
});

type DnsProviderForm = z.infer<typeof DnsProviderSchema>;

const defaultValues: DnsProviderForm = {
	name: "",
	providerType: "cloudflare",
	apiToken: "",
	accessKeyId: "",
	secretAccessKey: "",
	apiKey: "",
	secretApiKey: "",
	endpoint: "ovh-eu",
	applicationKey: "",
	applicationSecret: "",
	consumerKey: "",
	clientIp: "",
	apiUser: "",
	zone: "",
};

const buildConfig = (data: DnsProviderForm) => {
	switch (data.providerType) {
		case "cloudflare":
			return {
				providerType: "cloudflare" as const,
				apiToken: data.apiToken,
			};
		case "route53":
			return {
				providerType: "route53" as const,
				accessKeyId: data.accessKeyId,
				secretAccessKey: data.secretAccessKey,
			};
		case "porkbun":
			return {
				providerType: "porkbun" as const,
				apiKey: data.apiKey,
				secretApiKey: data.secretApiKey,
			};
		case "infomaniak":
			return {
				providerType: "infomaniak" as const,
				apiToken: data.apiToken,
			};
		case "ovh":
			return {
				providerType: "ovh" as const,
				endpoint: data.endpoint,
				applicationKey: data.applicationKey,
				applicationSecret: data.applicationSecret,
				consumerKey: data.consumerKey,
				zone: data.zone.trim() || undefined,
			};
		case "hetzner":
			return {
				providerType: "hetzner" as const,
				apiToken: data.apiToken,
			};
		case "digitalocean":
			return {
				providerType: "digitalocean" as const,
				apiToken: data.apiToken,
			};
		case "hostinger":
			return {
				providerType: "hostinger" as const,
				apiToken: data.apiToken,
			};
		case "parspack":
			return {
				providerType: "parspack" as const,
				apiToken: data.apiToken,
			};
		case "namecheap":
			return {
				providerType: "namecheap" as const,
				apiUser: data.apiUser,
				apiKey: data.apiKey,
				clientIp: data.clientIp,
			};
	}
};

const extractErrorMessage = (err: unknown) => {
	if (!(err instanceof Error)) return undefined;
	try {
		const issues = JSON.parse(err.message) as { message?: string }[];
		if (Array.isArray(issues)) {
			return issues
				.map((issue) => issue.message)
				.filter(Boolean)
				.join(", ");
		}
	} catch {}
	return err.message;
};

interface Props {
	dnsProviderId?: string;
}

export const HandleDnsProvider = ({ dnsProviderId }: Props) => {
	const utils = api.useUtils();
	const [isOpen, setIsOpen] = useState(false);

	const { data: provider } = api.dnsProvider.one.useQuery(
		{ dnsProviderId: dnsProviderId || "" },
		{ enabled: !!dnsProviderId && isOpen },
	);

	const { mutateAsync, isPending, error, isError } = dnsProviderId
		? api.dnsProvider.update.useMutation()
		: api.dnsProvider.create.useMutation();

	const { mutateAsync: testConnection, isPending: isTesting } =
		api.dnsProvider.testConnection.useMutation();

	const form = useForm<DnsProviderForm>({
		defaultValues,
		resolver: zodResolver(DnsProviderSchema),
	});

	const providerType = form.watch("providerType");

	useEffect(() => {
		if (provider) {
			form.reset({
				...defaultValues,
				name: provider.name,
				providerType: provider.config.providerType,
				...(provider.config.providerType === "cloudflare" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "route53" && {
					accessKeyId: provider.config.accessKeyId,
					secretAccessKey: provider.config.secretAccessKey,
				}),
				...(provider.config.providerType === "porkbun" && {
					apiKey: provider.config.apiKey,
					secretApiKey: provider.config.secretApiKey,
				}),
				...(provider.config.providerType === "infomaniak" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "ovh" && {
					endpoint: provider.config.endpoint,
					applicationKey: provider.config.applicationKey,
					applicationSecret: provider.config.applicationSecret,
					consumerKey: provider.config.consumerKey,
					zone: provider.config.zone ?? "",
				}),
				...(provider.config.providerType === "hetzner" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "digitalocean" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "hostinger" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "parspack" && {
					apiToken: provider.config.apiToken,
				}),
				...(provider.config.providerType === "namecheap" && {
					apiUser: provider.config.apiUser,
					apiKey: provider.config.apiKey,
					clientIp: provider.config.clientIp,
				}),
			});
		} else if (!dnsProviderId) {
			form.reset(defaultValues);
		}
	}, [provider, dnsProviderId, form, isOpen]);

	const onSubmit = async (data: DnsProviderForm) => {
		const payload: any = {
			name: data.name,
			config: buildConfig(data),
			...(dnsProviderId && { dnsProviderId }),
		};
		await mutateAsync(payload)
			.then(() => {
				toast.success(
					dnsProviderId ? "DNS provider updated" : "DNS provider created",
				);
				utils.dnsProvider.all.invalidate();
				if (dnsProviderId) {
					utils.dnsProvider.one.invalidate({ dnsProviderId });
					utils.dnsProvider.listZones.invalidate({ dnsProviderId });
				}
				setIsOpen(false);
			})
			.catch(() => {});
	};

	const onTestConnection = async () => {
		const isValid = await form.trigger();
		if (!isValid) {
			return;
		}
		const data = form.getValues();
		await testConnection({
			config: buildConfig(data),
			...(dnsProviderId && { dnsProviderId }),
		})
			.then(() => {
				toast.success("Connection successful");
			})
			.catch((err) => {
				toast.error("Connection failed", {
					description: extractErrorMessage(err),
				});
			});
	};

	const textField = (
		name:
			| "apiToken"
			| "clientIp"
			| "apiUser"
			| "accessKeyId"
			| "secretAccessKey"
			| "apiKey"
			| "secretApiKey"
			| "applicationKey"
			| "applicationSecret"
			| "consumerKey",
		label: string,
		secret?: boolean,
	) => (
		<FormField
			control={form.control}
			name={name}
			render={({ field }) => (
				<FormItem>
					<FormLabel>{label}</FormLabel>
					<FormControl>
						<Input
							type={secret ? "password" : "text"}
							autoComplete="off"
							{...field}
						/>
					</FormControl>
					<FormMessage />
				</FormItem>
			)}
		/>
	);

	return (
		<Dialog open={isOpen} onOpenChange={setIsOpen}>
			<DialogTrigger asChild>
				{dnsProviderId ? (
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						aria-label="Edit"
					>
						<Pencil className="size-3.5" />
					</Button>
				) : (
					<Button size="sm">
						<Plus className="size-3.5" />
						Add provider
					</Button>
				)}
			</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{dnsProviderId
							? `Edit ${providerLabels[providerType]}`
							: "Add DNS provider"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-dns-provider"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid w-full gap-4"
					>
						{!dnsProviderId && (
							<div className="grid grid-cols-3 gap-0.5 rounded-lg border border-border p-0.5 sm:grid-cols-5">
								{(Object.keys(providerLabels) as ProviderType[]).map(
									(value) => {
										const ProviderIcon = dnsProviderIcons[value];
										return (
											<button
												key={value}
												type="button"
												onClick={() => form.setValue("providerType", value)}
												className={cn(
													"flex flex-col items-center gap-1.5 rounded-md px-2 py-2.5 text-xs transition-colors",
													providerType === value
														? "bg-foreground/10 font-medium text-foreground ring-1 ring-muted-foreground/30"
														: "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
												)}
											>
												<ProviderIcon className="size-5" />
												{providerLabels[value]}
											</button>
										);
									},
								)}
							</div>
						)}

						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="name"
								render={({ field }) => (
									<FormItem
										className={cn(
											providerType !== "cloudflare" &&
												providerType !== "infomaniak" &&
												providerType !== "hetzner" &&
												providerType !== "digitalocean" &&
												providerType !== "hostinger" &&
												providerType !== "parspack" &&
												"sm:col-span-2",
										)}
									>
										<FormLabel>Name</FormLabel>
										<FormControl>
											<Input placeholder={`prod-${providerType}`} {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							{(providerType === "cloudflare" ||
								providerType === "infomaniak" ||
								providerType === "hetzner" ||
								providerType === "digitalocean" ||
								providerType === "hostinger" ||
								providerType === "parspack") &&
								textField("apiToken", "API token", true)}
							{providerType === "route53" && (
								<>
									{textField("accessKeyId", "Access key ID")}
									{textField("secretAccessKey", "Secret access key", true)}
								</>
							)}
							{providerType === "porkbun" && (
								<>
									{textField("apiKey", "API key")}
									{textField("secretApiKey", "Secret API key", true)}
								</>
							)}
							{providerType === "namecheap" && (
								<>
									{textField("apiUser", "API user")}
									{textField("apiKey", "API key", true)}
									{textField("clientIp", "Client IP")}
								</>
							)}
							{providerType === "ovh" && (
								<>
									<FormField
										control={form.control}
										name="endpoint"
										render={({ field }) => (
											<FormItem>
												<FormLabel>API endpoint</FormLabel>
												<Select
													onValueChange={field.onChange}
													value={field.value}
												>
													<FormControl>
														<SelectTrigger className="w-full">
															<SelectValue placeholder="Select an endpoint" />
														</SelectTrigger>
													</FormControl>
													<SelectContent>
														{Object.entries(ovhEndpointLabels).map(
															([value, label]) => (
																<SelectItem key={value} value={value}>
																	{label}
																</SelectItem>
															),
														)}
													</SelectContent>
												</Select>
												<FormMessage />
											</FormItem>
										)}
									/>
									{textField("applicationKey", "Application key")}
									{textField("applicationSecret", "Application secret", true)}
									{textField("consumerKey", "Consumer key", true)}
								</>
							)}
						</div>

						<p className="text-xs text-muted-foreground">
							{providerHints[providerType]}
						</p>

						{providerType === "ovh" && (
							<Collapsible
								className="rounded-lg border border-border"
								defaultOpen={!!form.getValues("zone")}
							>
								<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
									<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
									Advanced
									<span className="ml-auto text-xs font-normal text-muted-foreground">
										Single zone
									</span>
								</CollapsibleTrigger>
								<CollapsibleContent className="grid gap-4 border-t border-border px-4 py-4">
									<FormField
										control={form.control}
										name="zone"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Zone</FormLabel>
												<FormControl>
													<Input placeholder="example.com" {...field} />
												</FormControl>
												<p className="text-xs text-muted-foreground">
													Only list and change records in this zone. The{" "}
													<code>GET /domain/zone</code> right isn't needed then.
													Enforced by Dokploy only, so also scope the OVH token
													for a hard guarantee.
												</p>
												<FormMessage />
											</FormItem>
										)}
									/>
								</CollapsibleContent>
							</Collapsible>
						)}
					</form>
				</Form>

				{isError && <p className="app-error">{extractErrorMessage(error)}</p>}

				<DialogFooter className="sm:justify-between">
					<Button
						type="button"
						variant="secondary"
						isLoading={isTesting}
						onClick={onTestConnection}
					>
						<FlaskConical />
						Test
					</Button>
					<div className="flex flex-col-reverse gap-2 sm:flex-row">
						<Button
							variant="secondary"
							type="button"
							onClick={() => setIsOpen(false)}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							form="hook-form-dns-provider"
							isLoading={isPending}
						>
							{!dnsProviderId && <Plus />}
							{dnsProviderId ? "Save" : "Add provider"}
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
