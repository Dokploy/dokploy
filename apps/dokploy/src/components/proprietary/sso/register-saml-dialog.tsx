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
import { Textarea } from "~/components/ui/textarea";
import { api } from "~/utils/api";
import { useUrl } from "~/utils/hooks/use-url";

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

const samlProviderSchema = z.object({
	providerId: z.string().min(1, "Provider ID is required").trim(),
	issuer: z.string().min(1, "Issuer URL is required").url("Invalid URL").trim(),
	domains: domainsArraySchema,
	entryPoint: z
		.string()
		.min(1, "IdP SSO URL is required")
		.url("Invalid URL")
		.trim(),
	cert: z.string().min(1, "IdP signing certificate is required"),
	idpMetadataXml: z.string().optional(),
});

type SamlProviderForm = z.infer<typeof samlProviderSchema>;

interface RegisterSamlDialogProps {
	providerId?: string;
	children: React.ReactNode;
}

const formDefaultValues: SamlProviderForm = {
	providerId: "",
	issuer: "",
	domains: [""],
	entryPoint: "",
	cert: "",
	idpMetadataXml: "",
};

function parseSamlConfig(samlConfig: string | null): {
	entryPoint?: string;
	cert?: string;
	idpMetadataXml?: string;
} | null {
	if (!samlConfig) return null;
	try {
		const parsed = JSON.parse(samlConfig) as {
			entryPoint?: string;
			cert?: string;
			idpMetadata?: { metadata?: string };
		};
		return {
			entryPoint: parsed.entryPoint,
			cert: parsed.cert,
			idpMetadataXml: parsed.idpMetadata?.metadata,
		};
	} catch {
		return null;
	}
}

export function RegisterSamlDialog({
	providerId,
	children,
}: RegisterSamlDialogProps) {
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
	const isPending = isEdit
		? updateMutation.isPending
		: registerMutation.isPending;

	const baseURL = useUrl();

	const form = useForm<SamlProviderForm>({
		resolver: zodResolver(samlProviderSchema),
		defaultValues: formDefaultValues,
	});

	useEffect(() => {
		if (!data || !open) return;
		const domains = data.domain
			? data.domain
					.split(",")
					.map((d) => d.trim())
					.filter(Boolean)
			: [""];
		if (domains.length === 0) domains.push("");
		const saml = parseSamlConfig(data.samlConfig);
		form.reset({
			providerId: data.providerId,
			issuer: data.issuer,
			domains,
			entryPoint: saml?.entryPoint ?? "",
			cert: saml?.cert ?? "",
			idpMetadataXml: saml?.idpMetadataXml ?? "",
		});
	}, [data, open, form]);

	const watchedProviderId = useWatch({
		control: form.control,
		name: "providerId",
		defaultValue: "",
	});

	const isSubmitting = form.formState.isSubmitting;

	const onSubmit = async (data: SamlProviderForm) => {
		try {
			const generateSpMetadata = (providerId: string) => {
				return `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${baseURL}">
    <md:SPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
        <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${baseURL}/api/auth/sso/saml2/callback/${providerId}" index="1"/>
    </md:SPSSODescriptor>
</md:EntityDescriptor>`;
			};

			await mutateAsync({
				providerId: data.providerId,
				issuer: data.issuer,
				domains: data.domains.filter(Boolean),
				samlConfig: {
					entryPoint: data.entryPoint,
					cert: data.cert,
					callbackUrl: `${baseURL}/api/auth/sso/saml2/callback/${data.providerId}`,
					audience: baseURL,
					idpMetadata: data.idpMetadataXml?.trim()
						? { metadata: data.idpMetadataXml.trim() }
						: undefined,
					spMetadata: {
						metadata: generateSpMetadata(data.providerId),
					},
					mapping: {
						id: "nameID",
						email: "email",
						name: "displayName",
						firstName: "givenName",
						lastName: "surname",
					},
				},
			});

			toast.success(isEdit ? "SAML provider updated" : "SAML provider added");
			form.reset(formDefaultValues);
			setOpen(false);
			await utils.sso.listProviders.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to register SAML provider",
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
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>
						{isEdit ? "Edit SAML provider" : "Add SAML provider"}
					</DialogTitle>
				</DialogHeader>
				<Form {...form}>
					<form
						id="hook-form-saml-provider"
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
												placeholder="okta-saml"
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
						</div>
						<FormField
							control={form.control}
							name="entryPoint"
							render={({ field }) => (
								<FormItem>
									<FormLabel>IdP SSO URL</FormLabel>
									<FormControl>
										<Input
											placeholder="https://idp.example.com/sso"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						{baseURL && (
							<p className="-mt-1 truncate text-xs text-muted-foreground">
								Callback URL{" "}
								<span className="font-mono text-foreground">
									{baseURL}/api/auth/sso/saml2/callback/
									{watchedProviderId?.trim() || "..."}
								</span>
							</p>
						)}
						<FormField
							control={form.control}
							name="cert"
							render={({ field }) => (
								<FormItem>
									<FormLabel>Signing certificate (X.509)</FormLabel>
									<FormControl>
										<Textarea
											placeholder="-----BEGIN CERTIFICATE-----"
											rows={4}
											className="font-mono text-xs"
											{...field}
										/>
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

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
									IdP metadata XML
								</span>
							</CollapsibleTrigger>
							<CollapsibleContent className="border-t border-border">
								<div className="grid gap-2 px-4 py-4">
									<FormField
										control={form.control}
										name="idpMetadataXml"
										render={({ field }) => (
											<FormItem>
												<FormLabel>IdP metadata XML</FormLabel>
												<FormControl>
													<Textarea
														placeholder="<EntityDescriptor ...>"
														rows={5}
														className="font-mono text-xs"
														{...field}
													/>
												</FormControl>
												<p className="text-xs text-muted-foreground">
													Overrides issuer, SSO URL and certificate when set.
												</p>
												<FormMessage />
											</FormItem>
										)}
									/>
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
						form="hook-form-saml-provider"
						isLoading={isPending}
					>
						{isEdit ? <Save /> : <Plus />}
						{isEdit ? "Save" : "Add provider"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
