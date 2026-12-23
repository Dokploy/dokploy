import {
	INVALID_HOSTNAME_MESSAGE,
	VALID_HOSTNAME_REGEX,
} from "@dokploy/server/utils/hostname-validation";
import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { GlobeIcon } from "lucide-react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { showDnsSyncResult } from "~/components/dashboard/application/domains/dns-sync-toast";
import {
	isCandidateHost,
	ManageDnsRecord,
} from "~/components/dashboard/application/domains/manage-dns-record";
import { ManagedDnsStatus } from "~/components/dashboard/application/domains/managed-dns-status";
import { showCertificateConflictsHint } from "~/components/dashboard/settings/servers/actions/fix-certificate-conflicts";
import { AlertBlock } from "~/components/shared/alert-block";
import { Button } from "~/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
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
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

const addServerDomain = z
	.object({
		domain: z
			.string()
			.trim()
			.toLowerCase()
			// empty clears the server domain and reverts to IP-only access
			.refine((val) => val === "" || VALID_HOSTNAME_REGEX.test(val), {
				message: INVALID_HOSTNAME_MESSAGE,
			}),
		letsEncryptEmail: z.string().trim(),
		https: z.boolean().optional(),
		certificateType: z.enum(["letsencrypt", "none", "custom"]),
		dnsEnabled: z.boolean().optional(),
		dnsProviderId: z.string().optional(),
		dnsProxied: z.boolean().optional(),
		dnsReleaseRecord: z.boolean().optional(),
	})
	.superRefine((data, ctx) => {
		if (data.domain && data.https && !data.certificateType) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["certificateType"],
				message: "Required",
			});
		}
		if (
			data.domain &&
			data.https &&
			data.certificateType === "letsencrypt" &&
			!data.letsEncryptEmail
		) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message:
					"LetsEncrypt email is required when certificate type is letsencrypt",
				path: ["letsEncryptEmail"],
			});
		}
	});

type AddServerDomain = z.infer<typeof addServerDomain>;

export const WebDomain = () => {
	const { data, refetch } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{
			refetchInterval: (query) =>
				query.state.data?.dns?.status === "pending" &&
				query.state.dataUpdateCount < 60
					? 3000
					: false,
		},
	);
	const { mutateAsync, isPending } =
		api.settings.assignDomainServer.useMutation();
	const { mutateAsync: syncPanelDns } = api.settings.syncPanelDns.useMutation();
	const { mutateAsync: replacePanelDns } =
		api.settings.replacePanelDns.useMutation();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadDns = permissions?.dnsProvider.read ?? false;
	const { data: dnsProviders } = api.dnsProvider.all.useQuery(undefined, {
		enabled: canReadDns,
	});
	const dnsProviderName = dnsProviders?.find(
		(provider) => provider.dnsProviderId === data?.dnsProviderId,
	)?.name;
	// The panel is shared by every organization; its record may belong to another one's provider.
	const foreignProvider =
		!!data?.dnsProviderId && !!dnsProviders && !dnsProviderName;

	const form = useForm<AddServerDomain>({
		defaultValues: {
			domain: "",
			certificateType: "none",
			letsEncryptEmail: "",
			https: false,
			dnsEnabled: false,
			dnsProxied: false,
			dnsReleaseRecord: true,
		},
		resolver: zodResolver(addServerDomain),
	});
	const https = form.watch("https");
	const domain = form.watch("domain") || "";
	const host = data?.host || "";
	const hasChanged = domain !== host;
	useEffect(() => {
		if (data) {
			form.reset({
				domain: data?.host || "",
				certificateType: data?.certificateType || "none",
				letsEncryptEmail: data?.letsEncryptEmail || "",
				https: data?.https || false,
				dnsEnabled: !!data.dnsProviderId,
				dnsProviderId: data.dnsProviderId ?? undefined,
				dnsProxied: data.dns?.proxied ?? false,
				dnsReleaseRecord: true,
			});
		}
	}, [form, form.reset, data]);

	const onSubmit = async (data: AddServerDomain) => {
		await mutateAsync({
			host: data.domain,
			letsEncryptEmail: data.letsEncryptEmail,
			certificateType: data.certificateType,
			https: data.https,
			dnsProviderId: foreignProvider
				? undefined
				: data.dnsEnabled && data.dnsProviderId && isCandidateHost(data.domain)
					? data.dnsProviderId
					: null,
			dnsProxied: data.dnsProxied,
			releaseDnsRecord: data.dnsReleaseRecord !== false,
		})
			.then(async (result) => {
				await refetch();
				toast.success("Domain Assigned");
				if (typeof result === "object") {
					showDnsSyncResult(result);
					showCertificateConflictsHint(result.certificateConflicts);
				}
			})
			.catch(() => {
				toast.error("Error assigning the domain");
			});
	};

	return (
		<div className="w-full">
			<Card className="h-full bg-sidebar  p-1.5 sm:p-2.5 rounded-xl  max-w-5xl mx-auto">
				<div className="rounded-xl bg-background shadow-md ">
					<CardHeader className="flex flex-row gap-2 flex-wrap justify-between items-center">
						<div className="flex flex-col gap-1">
							<CardTitle className="text-xl flex flex-row gap-2">
								<GlobeIcon className="size-6 text-muted-foreground self-center" />
								Server Domain
							</CardTitle>
							<CardDescription>
								Add a domain to your server application.
							</CardDescription>
						</div>
						{data?.dnsProviderId && (
							<ManagedDnsStatus
								dns={data.dns}
								providerName={
									foreignProvider ? "another organization" : dnsProviderName
								}
								canManage={
									!foreignProvider && (permissions?.dnsProvider.update ?? false)
								}
								onSync={(replace) =>
									replace ? replacePanelDns() : syncPanelDns()
								}
								onStopManaging={async (releaseDnsRecord) => {
									const result = await mutateAsync({
										host: data.host ?? "",
										letsEncryptEmail: data.letsEncryptEmail,
										certificateType: data.certificateType,
										https: data.https,
										dnsProviderId: null,
										releaseDnsRecord,
									});
									return typeof result === "object" ? result : {};
								}}
								onChanged={refetch}
							/>
						)}
					</CardHeader>
					<CardContent className="px-3 sm:px-6 space-y-2 py-6 border-t">
						{/* Warning for GitHub webhook URL changes */}
						{hasChanged && (
							<AlertBlock type="warning">
								<div className="space-y-2">
									<p className="font-medium">⚠️ Important: URL Change Impact</p>
									<p>
										If you change the Dokploy Server URL make sure to update
										your Github Apps to keep the auto-deploy working and preview
										deployments working.
									</p>
								</div>
							</AlertBlock>
						)}
						<Form {...form}>
							<form
								onSubmit={form.handleSubmit(onSubmit)}
								className="overflow-hidden rounded-xl border border-input bg-card"
							>
								<div className="grid grid-cols-2 gap-x-4 gap-y-5 p-5">
									<FormField
										control={form.control}
										name="domain"
										render={({ field }) => {
											return (
												<FormItem className="col-span-2 md:col-span-1">
													<FormLabel>Domain</FormLabel>
													<FormControl>
														<Input
															className="w-full"
															placeholder={"dokploy.com"}
															{...field}
														/>
													</FormControl>
													<FormMessage />
												</FormItem>
											);
										}}
									/>

									<div className="col-span-2">
										{!foreignProvider && (
											<ManageDnsRecord
												form={form}
												hostField="domain"
												autoEnable={!data?.host}
												isOpen
												initialProviderId={data?.dnsProviderId}
												managedRecord={data?.dns?.record}
											/>
										)}
										{canReadDns && dnsProviders?.length === 0 && domain && (
											<p className="text-xs text-muted-foreground">
												<Link
													to="/settings/$section"
													params={{ section: "dns" }}
													className="underline"
												>
													Connect a DNS provider
												</Link>{" "}
												to create this record automatically.
											</p>
										)}
									</div>

									<FormField
										control={form.control}
										name="letsEncryptEmail"
										render={({ field }) => {
											return (
												<FormItem className="col-span-2 md:col-span-1">
													<FormLabel>Let's Encrypt Email</FormLabel>
													<FormControl>
														<Input
															className="w-full"
															placeholder={"Dp4kz@example.com"}
															{...field}
														/>
													</FormControl>
													<FormMessage />
												</FormItem>
											);
										}}
									/>
									<div className="col-span-2 flex flex-wrap items-center gap-4">
										<FormField
											control={form.control}
											name="https"
											render={({ field }) => (
												<FormItem className="flex flex-row items-center gap-2.5 space-y-0">
													<FormControl>
														<Switch
															checked={field.value}
															onCheckedChange={field.onChange}
														/>
													</FormControl>
													<FormLabel className="cursor-pointer font-normal">
														HTTPS
													</FormLabel>
												</FormItem>
											)}
										/>
										{https && (
											<FormField
												control={form.control}
												name="certificateType"
												render={({ field }) => (
													<FormItem className="space-y-0">
														<Select
															onValueChange={field.onChange}
															value={field.value}
														>
															<FormControl>
																<SelectTrigger
																	className="h-9 w-[170px]"
																	aria-label="Certificate provider"
																>
																	<SelectValue placeholder="Certificate" />
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																<SelectItem value={"none"}>
																	No certificate
																</SelectItem>
																<SelectItem value={"letsencrypt"}>
																	Let's Encrypt
																</SelectItem>
															</SelectContent>
														</Select>
														<FormMessage />
													</FormItem>
												)}
											/>
										)}
									</div>
								</div>
								<div className="flex items-center justify-between gap-4 border-border border-t bg-background px-5 py-3">
									<span className="text-[12px] text-muted-foreground/70">
										{form.watch("dnsEnabled")
											? "Dokploy creates the DNS record when you save."
											: "Point the domain's DNS to this server before saving."}
									</span>
									<Button isLoading={isPending} type="submit" size="sm">
										Save
									</Button>
								</div>
							</form>
						</Form>
					</CardContent>
				</div>
			</Card>
		</div>
	);
};
