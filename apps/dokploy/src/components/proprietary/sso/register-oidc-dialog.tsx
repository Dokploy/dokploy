"use client";

import { standardSchemaResolver as zodResolver } from "@hookform/resolvers/standard-schema";
import { ChevronRight, Plus, Save, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { api } from "~/utils/api";
import { useUrl } from "~/utils/hooks/use-url";

const DEFAULT_SCOPES = ["openid", "email", "profile"];

const domainsArraySchema = z
	.array(z.string().trim())
	.superRefine((arr, ctx) => {
		const filled = arr.filter((s) => s.length > 0);
		if (filled.length < 1) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				message: "At least one domain is required",
				path: [],
			});
		}
	});

const scopesArraySchema = z.array(z.string().trim());

const mappingSchema = z.object({
	id: z.string().min(1, "Required").trim(),
	email: z.string().min(1, "Required").trim(),
	emailVerified: z.string().trim(),
	name: z.string().min(1, "Required").trim(),
	image: z.string().trim(),
});

const oidcProviderSchema = z.object({
	providerId: z.string().min(1, "Provider ID is required").trim(),
	issuer: z.string().min(1, "Issuer URL is required").url("Invalid URL").trim(),
	domains: domainsArraySchema,
	clientId: z.string().min(1, "Client ID is required").trim(),
	clientSecret: z.string().min(1, "Client secret is required"),
	scopes: scopesArraySchema,
	mapping: mappingSchema,
});

type OidcProviderForm = z.infer<typeof oidcProviderSchema>;

type ClaimMapping = z.infer<typeof mappingSchema>;

const isAzureIssuer = (issuer: string) =>
	issuer.includes("login.microsoftonline.com");

// Microsoft Graph UserInfo endpoint (used by discovery) returns `email`, not
// `preferred_username` — the latter is only present in the ID token. Default
// Azure/Entra to the `email` claim so discovery-based login resolves the email.
const azureMapping: ClaimMapping = {
	id: "sub",
	email: "email",
	emailVerified: "email_verified",
	name: "name",
	image: "",
};

const genericMapping: ClaimMapping = {
	id: "sub",
	email: "email",
	emailVerified: "email_verified",
	name: "preferred_username",
	image: "picture",
};

const defaultMappingFor = (issuer: string): ClaimMapping =>
	isAzureIssuer(issuer) ? azureMapping : genericMapping;

const MAPPING_FIELDS: Array<{
	key: keyof ClaimMapping;
	label: string;
	placeholder: string;
	optional?: boolean;
}> = [
	{ key: "id", label: "User ID", placeholder: "sub" },
	{ key: "email", label: "Email", placeholder: "email" },
	{
		key: "emailVerified",
		label: "Email verified",
		placeholder: "email_verified",
		optional: true,
	},
	{ key: "name", label: "Name", placeholder: "name" },
	{ key: "image", label: "Image", placeholder: "picture", optional: true },
];

interface RegisterOidcDialogProps {
	providerId?: string;
	children: React.ReactNode;
}

const formDefaultValues = {
	providerId: "",
	issuer: "",
	domains: [""],
	clientId: "",
	clientSecret: "",
	scopes: [...DEFAULT_SCOPES],
	mapping: { ...genericMapping },
};

function parseOidcConfig(oidcConfig: string | null): {
	clientId?: string;
	clientSecret?: string;
	scopes?: string[];
	mapping?: Partial<ClaimMapping>;
} | null {
	if (!oidcConfig) return null;
	try {
		const parsed = JSON.parse(oidcConfig) as {
			clientId?: string;
			clientSecret?: string;
			scopes?: string[];
			mapping?: Partial<ClaimMapping>;
		};
		return {
			clientId: parsed.clientId,
			clientSecret: parsed.clientSecret,
			scopes: Array.isArray(parsed.scopes) ? parsed.scopes : undefined,
			mapping:
				parsed.mapping && typeof parsed.mapping === "object"
					? parsed.mapping
					: undefined,
		};
	} catch {
		return null;
	}
}

export function RegisterOidcDialog({
	providerId,
	children,
}: RegisterOidcDialogProps) {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);

	const { data } = api.sso.one.useQuery(
		{ providerId: providerId ?? "" },
		{ enabled: !!providerId && open },
	);
	const registerMutation = api.sso.register.useMutation();
	const updateMutation = api.sso.update.useMutation();

	const isEdit = !!providerId;
	const mutateAsync = isEdit
		? updateMutation.mutateAsync
		: registerMutation.mutateAsync;
	const isLoading = isEdit
		? updateMutation.isPending
		: registerMutation.isPending;

	const form = useForm<OidcProviderForm>({
		resolver: zodResolver(oidcProviderSchema),
		defaultValues: formDefaultValues,
	});

	const watchedProviderId = useWatch({
		control: form.control,
		name: "providerId",
		defaultValue: "",
	});

	const watchedIssuer = useWatch({
		control: form.control,
		name: "issuer",
		defaultValue: "",
	});

	const baseURL = useUrl();

	// Register mode: keep the mapping defaults in sync with the issuer so
	// Azure/Entra gets the `email`-claim default. Editing the issuer after
	// customizing the mapping resets it to the issuer's default.
	useEffect(() => {
		if (isEdit) return;
		form.setValue("mapping", { ...defaultMappingFor(watchedIssuer) });
	}, [watchedIssuer, isEdit, form]);

	useEffect(() => {
		if (!data || !open) return;
		const domains = data.domain
			? data.domain
					.split(",")
					.map((d) => d.trim())
					.filter(Boolean)
			: [""];
		if (domains.length === 0) domains.push("");
		const oidc = parseOidcConfig(data.oidcConfig);
		const baseMapping = defaultMappingFor(data.issuer);
		form.reset({
			providerId: data.providerId,
			issuer: data.issuer,
			domains,
			clientId: oidc?.clientId ?? "",
			clientSecret: oidc?.clientSecret ?? "",
			scopes:
				oidc?.scopes && oidc.scopes.length > 0
					? oidc.scopes
					: [...DEFAULT_SCOPES],
			mapping: {
				id: oidc?.mapping?.id ?? baseMapping.id,
				email: oidc?.mapping?.email ?? baseMapping.email,
				emailVerified: oidc?.mapping?.emailVerified ?? "",
				name: oidc?.mapping?.name ?? baseMapping.name,
				image: oidc?.mapping?.image ?? "",
			},
		});
	}, [data, open, form]);

	const isSubmitting = form.formState.isSubmitting;

	const onSubmit = async (data: OidcProviderForm) => {
		try {
			const scopes = data.scopes.filter(Boolean).length
				? data.scopes.filter(Boolean)
				: DEFAULT_SCOPES;

			const mapping = {
				id: data.mapping.id.trim(),
				email: data.mapping.email.trim(),
				name: data.mapping.name.trim(),
				...(data.mapping.emailVerified.trim()
					? { emailVerified: data.mapping.emailVerified.trim() }
					: {}),
				...(data.mapping.image.trim()
					? { image: data.mapping.image.trim() }
					: {}),
			};
			await mutateAsync({
				providerId: data.providerId,
				issuer: data.issuer,
				domains: data.domains.filter(Boolean),
				oidcConfig: {
					clientId: data.clientId,
					clientSecret: data.clientSecret,
					scopes,
					pkce: true,
					mapping,
				},
			});

			toast.success(isEdit ? "OIDC provider updated" : "OIDC provider added");
			form.reset(formDefaultValues);
			setOpen(false);
			await utils.sso.listProviders.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to register SSO provider",
			);
		}
	};

	const domainsError = form.formState.errors.domains;
	const domainsMessage =
		typeof domainsError?.message === "string"
			? domainsError.message
			: (domainsError as { root?: { message?: string } } | undefined)?.root
					?.message;

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{isEdit ? "Edit OIDC provider" : "Add OIDC provider"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-oidc-provider"
						onSubmit={form.handleSubmit(onSubmit)}
						className="grid gap-4"
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<FormField
								control={form.control}
								name="providerId"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Provider ID</FormLabel>
										<FormControl>
											<Input
												placeholder="okta"
												{...field}
												readOnly={isEdit}
												className={isEdit ? "text-muted-foreground" : undefined}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="issuer"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Issuer URL</FormLabel>
										<FormControl>
											<Input placeholder="https://idp.example.com" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="clientId"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Client ID</FormLabel>
										<FormControl>
											<Input {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name="clientSecret"
								render={({ field }) => (
									<FormItem>
										<FormLabel>Client secret</FormLabel>
										<FormControl>
											<Input type="password" {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						{baseURL && (
							<p className="-mt-1 truncate text-xs text-muted-foreground">
								Callback URL{" "}
								<span className="font-mono text-foreground">
									{baseURL}/api/auth/sso/callback/
									{watchedProviderId?.trim() || "..."}
								</span>
							</p>
						)}

						<FormField
							control={form.control}
							name="domains"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Email domains</FormLabel>
									<FormControl>
										<Input
											placeholder="company.com, acme.io"
											value={field.value.join(",")}
											onChange={(e) =>
												field.onChange(e.target.value.split(","))
											}
											onBlur={field.onBlur}
										/>
									</FormControl>
									{domainsMessage ? (
										<p className="text-sm text-destructive">{domainsMessage}</p>
									) : (
										<p className="text-xs text-muted-foreground">
											Members with these email domains sign in with this
											provider. Separate with commas.
										</p>
									)}
								</FormItem>
							)}
						/>

						<Collapsible className="rounded-lg border border-border">
							<CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-sm font-medium">
								<ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
								Advanced
								<span className="ml-auto text-xs font-normal text-muted-foreground">
									Scopes, claim mapping
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="border-t border-border">
								<div className="grid gap-4 px-4 py-4">
									<FormField
										control={form.control}
										name="scopes"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Scopes</FormLabel>
												<FormControl>
													<Input
														placeholder="openid email profile"
														className="font-mono text-sm"
														value={field.value.join(" ")}
														onChange={(e) =>
															field.onChange(e.target.value.split(" "))
														}
														onBlur={field.onBlur}
													/>
												</FormControl>
												<p className="text-xs text-muted-foreground">
													Space separated. Empty uses openid, email and profile.
												</p>
											</FormItem>
										)}
									/>
									<div className="grid gap-2">
										<FormLabel>Claim mapping</FormLabel>
										<div className="grid gap-3 sm:grid-cols-2">
											{MAPPING_FIELDS.map(
												({ key, label, placeholder, optional }) => (
													<FormField
														key={key}
														control={form.control}
														name={`mapping.${key}`}
														render={({ field }) => (
															<FormItem>
																<FormLabel className="text-xs text-muted-foreground">
																	{label}
																	{optional ? " (optional)" : ""}
																</FormLabel>
																<FormControl>
																	<Input placeholder={placeholder} {...field} />
																</FormControl>
																<FormMessage />
															</FormItem>
														)}
													/>
												),
											)}
										</div>
									</div>
								</div>
							</CollapsibleContent>
						</Collapsible>
					</form>
				</Form>
				<DialogFooter>
					<Button
						type="button"
						variant="secondary"
						onClick={() => setOpen(false)}
						disabled={isSubmitting}
					>
						<X />
						Cancel
					</Button>
					<Button
						type="submit"
						form="hook-form-oidc-provider"
						isLoading={isLoading}
					>
						{isEdit ? <Save /> : <Plus />}
						{isEdit ? "Save" : "Add provider"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
