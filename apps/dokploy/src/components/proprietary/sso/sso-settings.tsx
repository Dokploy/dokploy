"use client";

import {
	Eye,
	KeyRound,
	Pencil,
	Plus,
	ShieldCheck,
	Trash2,
	X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { useUrl } from "~/utils/hooks/use-url";
import { RegisterOidcDialog } from "./register-oidc-dialog";
import { RegisterSamlDialog } from "./register-saml-dialog";
import { ScimDialog } from "./scim-dialog";

type ProviderForDetails = {
	id: string | null;
	providerId: string;
	issuer: string;
	domain: string;
	oidcConfig: string | null;
	samlConfig: string | null;
	organizationId: string | null;
};

function parseOidcConfig(config: string | null): {
	clientId?: string;
	scopes?: string[];
} | null {
	if (!config) return null;
	try {
		const parsed = JSON.parse(config) as {
			clientId?: string;
			scopes?: string[];
		};
		return { clientId: parsed.clientId, scopes: parsed.scopes };
	} catch {
		return null;
	}
}

function parseSamlConfig(
	config: string | null,
): { entryPoint?: string } | null {
	if (!config) return null;
	try {
		const parsed = JSON.parse(config) as { entryPoint?: string };
		return { entryPoint: parsed.entryPoint };
	} catch {
		return null;
	}
}

export const SSOSettings = () => {
	const utils = api.useUtils();
	const [detailsProvider, setDetailsProvider] =
		useState<ProviderForDetails | null>(null);
	const baseURL = useUrl();
	const [manageOriginsOpen, setManageOriginsOpen] = useState(false);
	const [editingOrigin, setEditingOrigin] = useState<string | null>(null);
	const [editingValue, setEditingValue] = useState("");
	const [newOriginInput, setNewOriginInput] = useState("");

	const { data: providers, isPending } = api.sso.listProviders.useQuery();
	const { data: trustedOrigins = [] } = api.sso.getTrustedOrigins.useQuery(
		undefined,
		{ enabled: manageOriginsOpen },
	);
	const { mutateAsync: deleteProvider, isPending: isDeleting } =
		api.sso.deleteProvider.useMutation();
	const { mutateAsync: addTrustedOrigin, isPending: isAddingOrigin } =
		api.sso.addTrustedOrigin.useMutation();
	const { mutateAsync: removeTrustedOrigin, isPending: isRemovingOrigin } =
		api.sso.removeTrustedOrigin.useMutation();
	const { mutateAsync: updateTrustedOrigin, isPending: isUpdatingOrigin } =
		api.sso.updateTrustedOrigin.useMutation();

	const handleAddOrigin = async () => {
		const value = newOriginInput.trim();
		if (!value) return;
		try {
			await addTrustedOrigin({ origin: value });
			toast.success("Trusted origin added");
			setNewOriginInput("");
			await utils.sso.getTrustedOrigins.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to add trusted origin",
			);
		}
	};

	const handleRemoveOrigin = async (origin: string) => {
		try {
			await removeTrustedOrigin({ origin });
			toast.success("Trusted origin removed");
			if (editingOrigin === origin) setEditingOrigin(null);
			await utils.sso.getTrustedOrigins.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to remove trusted origin",
			);
		}
	};

	const handleStartEdit = (origin: string) => {
		setEditingOrigin(origin);
		setEditingValue(origin);
	};

	const handleSaveEdit = async () => {
		if (editingOrigin == null || !editingValue.trim()) {
			setEditingOrigin(null);
			return;
		}
		try {
			await updateTrustedOrigin({
				oldOrigin: editingOrigin,
				newOrigin: editingValue.trim(),
			});
			toast.success("Trusted origin updated");
			setEditingOrigin(null);
			setEditingValue("");
			await utils.sso.getTrustedOrigins.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to update trusted origin",
			);
		}
	};

	const handleCancelEdit = () => {
		setEditingOrigin(null);
		setEditingValue("");
	};

	const oidc = parseOidcConfig(detailsProvider?.oidcConfig ?? null);
	const saml = parseSamlConfig(detailsProvider?.samlConfig ?? null);
	const details: [string, string | undefined, boolean?][] = detailsProvider
		? [
				["Provider ID", detailsProvider.providerId, true],
				["Issuer", detailsProvider.issuer],
				["Domains", detailsProvider.domain.split(",").join(", ")],
				["Client ID", oidc?.clientId, true],
				["Scopes", oidc?.scopes?.join(" ")],
				["SSO URL", saml?.entryPoint],
				[
					"Callback URL",
					`${baseURL || "{baseURL}"}${detailsProvider.samlConfig ? "/api/auth/sso/saml2/callback/" : "/api/auth/sso/callback/"}${detailsProvider.providerId}`,
					true,
				],
			]
		: [];

	return (
		<>
			<StackedCard
				title="Identity providers"
				description="OIDC or SAML providers your members can sign in with."
				className="p-0"
				action={
					<div className="flex flex-wrap items-center gap-1.5">
						<Button
							variant="ghost"
							size="sm"
							className="text-muted-foreground"
							onClick={() => setManageOriginsOpen(true)}
						>
							<ShieldCheck />
							Trusted origins
						</Button>
						<ScimDialog>
							<Button
								variant="ghost"
								size="sm"
								className="text-muted-foreground"
							>
								<ShieldCheck />
								SCIM
							</Button>
						</ScimDialog>
						<RegisterSamlDialog>
							<Button variant="outline" size="sm">
								<Plus className="size-3.5" />
								SAML
							</Button>
						</RegisterSamlDialog>
						<RegisterOidcDialog>
							<Button size="sm">
								<Plus className="size-3.5" />
								OIDC
							</Button>
						</RegisterOidcDialog>
					</div>
				}
			>
				{isPending ? (
					<ListLoader rows={2} />
				) : !providers?.length ? (
					<EmptyState
						icon={KeyRound}
						title="No identity providers"
						description="Connect an OIDC or SAML provider to sign in with SSO."
					/>
				) : (
					<RowList>
						{providers.map((provider) => {
							const isOidc = !!provider.oidcConfig;
							const isSaml = !!provider.samlConfig;
							return (
								<Row
									key={provider.id}
									title={
										<>
											<span className="truncate">{provider.providerId}</span>
											<span className="rounded border border-border px-1.5 text-[10px] font-normal uppercase tracking-wide text-muted-foreground">
												{isSaml ? "SAML" : "OIDC"}
											</span>
										</>
									}
									meta={`${provider.domain.split(",").join(", ")} · ${provider.issuer}`}
									actions={
										<>
											<Button
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground"
												aria-label="Details"
												onClick={() =>
													setDetailsProvider({
														id: provider.id,
														providerId: provider.providerId,
														issuer: provider.issuer,
														domain: provider.domain,
														oidcConfig: provider.oidcConfig,
														samlConfig: provider.samlConfig,
														organizationId: provider.organizationId,
													})
												}
											>
												<Eye className="size-3.5" />
											</Button>
											{isOidc && (
												<RegisterOidcDialog providerId={provider.providerId}>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground"
														aria-label="Edit"
													>
														<Pencil className="size-3.5" />
													</Button>
												</RegisterOidcDialog>
											)}
											{isSaml && (
												<RegisterSamlDialog providerId={provider.providerId}>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground"
														aria-label="Edit"
													>
														<Pencil className="size-3.5" />
													</Button>
												</RegisterSamlDialog>
											)}
											<DialogAction
												title="Remove SSO provider"
												description={`Remove "${provider.providerId}"? Members can no longer sign in with this IdP.`}
												type="destructive"
												onClick={async () => {
													try {
														await deleteProvider({
															providerId: provider.providerId,
														});
														toast.success("Provider removed");
														await utils.sso.listProviders.invalidate();
													} catch (err) {
														toast.error(
															err instanceof Error
																? err.message
																: "Failed to remove provider",
														);
													}
												}}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground hover:text-destructive"
													aria-label="Remove"
													disabled={isDeleting}
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										</>
									}
								/>
							);
						})}
					</RowList>
				)}
			</StackedCard>

			<Dialog
				open={!!detailsProvider}
				onOpenChange={(open) => !open && setDetailsProvider(null)}
			>
				<DialogContent className="sm:max-w-xl">
					<DialogHeader>
						<DialogTitle>{detailsProvider?.providerId}</DialogTitle>
					</DialogHeader>
					<dl className="divide-y divide-border rounded-lg border border-border text-sm">
						{details
							.filter(([, value]) => value)
							.map(([label, value, mono]) => (
								<div
									key={label}
									className="grid gap-1 px-4 py-2.5 sm:grid-cols-[8rem_1fr] sm:gap-3"
								>
									<dt className="text-xs text-muted-foreground sm:pt-0.5">
										{label}
									</dt>
									<dd
										className={cn(
											"min-w-0 break-all",
											mono && "font-mono text-xs sm:pt-0.5",
										)}
									>
										{value}
									</dd>
								</div>
							))}
					</dl>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setDetailsProvider(null)}>
							<X />
							Close
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<Dialog open={manageOriginsOpen} onOpenChange={setManageOriginsOpen}>
				<DialogContent className="sm:max-w-xl">
					<DialogHeader>
						<DialogTitle>Trusted origins</DialogTitle>
					</DialogHeader>
					<div className="grid gap-3">
						<p className="text-xs text-muted-foreground">
							Origins allowed to receive SSO callbacks.
						</p>
						<div className="flex gap-2">
							<Input
								value={newOriginInput}
								onChange={(e) => setNewOriginInput(e.target.value)}
								placeholder="https://example.com"
								className="font-mono text-sm"
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										void handleAddOrigin();
									}
								}}
							/>
							<Button
								onClick={handleAddOrigin}
								disabled={!newOriginInput.trim()}
								isLoading={isAddingOrigin}
							>
								<Plus />
								Add
							</Button>
						</div>
						{trustedOrigins.length > 0 && (
							<div className="divide-y divide-border rounded-lg border border-border">
								{trustedOrigins.map((origin) => (
									<div
										key={origin}
										className="flex min-h-11 items-center gap-2 px-4 py-1.5"
									>
										{editingOrigin === origin ? (
											<>
												<Input
													value={editingValue}
													onChange={(e) => setEditingValue(e.target.value)}
													onKeyDown={(e) => {
														if (e.key === "Enter") {
															e.preventDefault();
															void handleSaveEdit();
														}
													}}
													className="h-8 flex-1 font-mono text-sm"
													autoFocus
												/>
												<Button
													size="sm"
													onClick={handleSaveEdit}
													disabled={!editingValue.trim()}
													isLoading={isUpdatingOrigin}
												>
													Save
												</Button>
												<Button
													size="sm"
													variant="secondary"
													onClick={handleCancelEdit}
												>
													Cancel
												</Button>
											</>
										) : (
											<>
												<span className="flex-1 break-all font-mono text-sm">
													{origin}
												</span>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Edit"
													onClick={() => handleStartEdit(origin)}
												>
													<Pencil className="size-3.5" />
												</Button>
												<DialogAction
													title="Remove trusted origin"
													description={`Remove "${origin}" from trusted origins?`}
													type="destructive"
													onClick={async () => handleRemoveOrigin(origin)}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground hover:text-destructive"
														aria-label="Remove"
														disabled={isRemovingOrigin}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</DialogAction>
											</>
										)}
									</div>
								))}
							</div>
						)}
					</div>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setManageOriginsOpen(false)}>
							<X />
							Close
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
};
