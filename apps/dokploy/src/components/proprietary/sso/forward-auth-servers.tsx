"use client";

import { Copy, Dices, Rocket, Settings, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DnsHelperModal } from "~/components/dashboard/application/domains/dns-helper-modal";
import { showCertificateConflictsHint } from "~/components/dashboard/settings/servers/actions/fix-certificate-conflicts";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";

type Target = { serverId: string | null; name: string };
type CertType = "none" | "letsencrypt" | "custom";
type DomainForm = {
	host: string;
	https: boolean;
	certificateType: CertType;
	customCertResolver: string;
};

export const ForwardAuthServers = () => {
	const utils = api.useUtils();
	const [enabled, setEnabled] = useState(false);
	const [deployTarget, setDeployTarget] = useState<Target | null>(null);
	const [selectedProviderId, setSelectedProviderId] = useState("");
	const [forms, setForms] = useState<Record<string, DomainForm>>({});

	useEffect(() => {
		const id = setTimeout(() => setEnabled(true), 0);
		return () => clearTimeout(id);
	}, []);

	const { data: hostIp } = api.settings.getIp.useQuery();
	const { data: servers, isPending } = api.forwardAuth.serverStatus.useQuery(
		undefined,
		{ enabled, refetchOnWindowFocus: false, staleTime: 30_000 },
	);
	const { data: providers } = api.forwardAuth.listProviders.useQuery(
		undefined,
		{
			enabled: !!deployTarget,
		},
	);

	const { mutateAsync: saveAuthDomain, isPending: isSaving } =
		api.forwardAuth.setAuthDomain.useMutation();
	const { mutateAsync: deployOnServer, isPending: isDeploying } =
		api.forwardAuth.deployOnServer.useMutation();
	const { mutateAsync: removeOnServer, isPending: isRemoving } =
		api.forwardAuth.removeOnServer.useMutation();
	const { mutateAsync: generateDomain, isPending: isGenerating } =
		api.domain.generateDomain.useMutation();

	const keyOf = (serverId: string | null) => serverId ?? "local";

	useEffect(() => {
		if (!servers) return;
		setForms((prev) => {
			const next = { ...prev };
			for (const srv of servers) {
				const key = srv.serverId ?? "local";
				if (next[key] === undefined) {
					next[key] = {
						host: srv.authDomain ?? "",
						https: srv.https ?? true,
						certificateType: (srv.certificateType ?? "letsencrypt") as CertType,
						customCertResolver: srv.customCertResolver ?? "",
					};
				}
			}
			return next;
		});
	}, [servers]);

	const hasProviders = (providers?.length ?? 0) > 0;

	const patchForm = (serverId: string | null, patch: Partial<DomainForm>) =>
		setForms((p) => {
			const key = keyOf(serverId);
			const current: DomainForm = p[key] ?? {
				host: "",
				https: true,
				certificateType: "letsencrypt",
				customCertResolver: "",
			};
			return { ...p, [key]: { ...current, ...patch } };
		});

	const handleSaveDomain = async (serverId: string | null) => {
		const f = forms[keyOf(serverId)];
		if (!f?.host.trim()) {
			toast.error("Enter an auth domain first");
			return false;
		}
		if (f.certificateType === "custom" && !f.customCertResolver.trim()) {
			toast.error("Enter the custom certificate resolver");
			return false;
		}
		try {
			const result = await saveAuthDomain({
				serverId,
				authDomain: f.host.trim(),
				https: f.https,
				certificateType: f.certificateType,
				customCertResolver: f.customCertResolver.trim() || undefined,
			});
			showCertificateConflictsHint(result.certificateConflicts);
			return true;
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error saving auth domain",
			);
			return false;
		}
	};

	const handleDeploy = async () => {
		if (!deployTarget || !selectedProviderId) {
			toast.error("Select an SSO provider first");
			return;
		}
		try {
			const saved = await handleSaveDomain(deployTarget.serverId);
			if (!saved) return;
			await deployOnServer({
				serverId: deployTarget.serverId,
				providerId: selectedProviderId,
			});
			await utils.forwardAuth.serverStatus.invalidate();
			toast.success("Authentication proxy deployed");
			setDeployTarget(null);
			setSelectedProviderId("");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error deploying proxy",
			);
		}
	};

	const handleRemove = async (serverId: string | null) => {
		try {
			await removeOnServer({ serverId });
			await utils.forwardAuth.serverStatus.invalidate();
			toast.success("Authentication proxy removed");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error removing proxy",
			);
		}
	};

	const handleGenerateDomain = async (serverId: string | null) => {
		try {
			const host = await generateDomain({
				appName: "auth",
				serverId: serverId ?? undefined,
			});
			patchForm(serverId, { host, https: false, certificateType: "none" });
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error generating domain",
			);
		}
	};

	const target = servers?.find(
		(srv) =>
			deployTarget && keyOf(srv.serverId) === keyOf(deployTarget.serverId),
	);
	const f = deployTarget ? forms[keyOf(deployTarget.serverId)] : undefined;

	const closeDialog = () => {
		setDeployTarget(null);
		setSelectedProviderId("");
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="min-w-0">
				<p className="text-sm font-medium">Application authentication</p>
				<p className="text-xs text-muted-foreground">
					Put apps behind an OIDC login. Deploy the auth proxy on each server
					that needs it.
				</p>
			</div>

			{isPending || !enabled ? (
				<ListLoader rows={2} />
			) : (
				<RowList>
					{servers?.map((srv) => {
						const key = keyOf(srv.serverId);
						const domain = srv.authDomain;
						return (
							<Row
								key={key}
								title={<span className="truncate">{srv.name}</span>}
								meta={
									domain ? (
										<span className="font-mono">
											{srv.https ? "https://" : "http://"}
											{domain}
										</span>
									) : (
										"No auth domain"
									)
								}
								status={
									srv.status === "running" ? (
										<StatusPill tone="success">Running</StatusPill>
									) : srv.status === "stopped" ? (
										<StatusPill>Not deployed</StatusPill>
									) : (
										<StatusPill tone="warning">Unknown</StatusPill>
									)
								}
								actions={
									<>
										<Button
											variant="ghost"
											size="xs"
											onClick={() =>
												setDeployTarget({
													serverId: srv.serverId,
													name: srv.name,
												})
											}
										>
											<Settings />
											{srv.status === "running" ? "Configure" : "Set up"}
										</Button>
										{srv.status === "running" && (
											<DialogAction
												title="Remove authentication proxy"
												description="Domains on this server protected with SSO will stop requiring authentication until re-enabled. Continue?"
												type="destructive"
												onClick={() => handleRemove(srv.serverId)}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground hover:text-destructive"
													aria-label="Remove proxy"
													isLoading={isRemoving}
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										)}
									</>
								}
							/>
						);
					})}
				</RowList>
			)}

			<Dialog
				open={!!deployTarget}
				onOpenChange={(open) => {
					if (!open) closeDialog();
				}}
			>
				<DialogContent className="sm:max-w-xl">
					<DialogHeader>
						<DialogTitle>Auth proxy · {deployTarget?.name}</DialogTitle>
					</DialogHeader>

					{deployTarget && (
						<div className="grid gap-4">
							<div className="grid gap-4 sm:grid-cols-2">
								<div className="grid gap-1.5">
									<Label>Auth domain</Label>
									<div className="flex gap-1">
										<Input
											placeholder="auth.acme.com"
											value={f?.host ?? ""}
											onChange={(e) =>
												patchForm(deployTarget.serverId, {
													host: e.target.value,
												})
											}
											className="font-mono text-sm"
										/>
										{f?.host && !f.host.includes("sslip.io") && (
											<DnsHelperModal
												domain={{ host: f.host, https: f.https }}
												serverIp={
													target?.ipAddress ?? hostIp?.toString() ?? undefined
												}
											/>
										)}
										<Button
											type="button"
											variant="ghost"
											size="icon"
											className="shrink-0 text-muted-foreground"
											isLoading={isGenerating}
											title="Generate sslip.io domain"
											aria-label="Generate sslip.io domain"
											onClick={() =>
												handleGenerateDomain(deployTarget.serverId)
											}
										>
											<Dices className="size-4" />
										</Button>
									</div>
								</div>
								<div className="grid gap-1.5">
									<Label>HTTPS</Label>
									<div className="flex h-9 items-center">
										<Switch
											aria-label="HTTPS"
											checked={f?.https ?? true}
											onCheckedChange={(checked) =>
												patchForm(deployTarget.serverId, {
													https: checked,
													certificateType: checked ? "letsencrypt" : "none",
												})
											}
										/>
									</div>
								</div>
								{f?.https && (
									<div className="grid gap-1.5 sm:col-span-2">
										<Label>Certificate</Label>
										<Select
											value={f.certificateType}
											onValueChange={(v) =>
												patchForm(deployTarget.serverId, {
													certificateType: v as CertType,
												})
											}
										>
											<SelectTrigger>
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value="none">None</SelectItem>
												<SelectItem value="letsencrypt">
													Let's Encrypt
												</SelectItem>
												<SelectItem value="custom">Custom resolver</SelectItem>
											</SelectContent>
										</Select>
										{f.certificateType === "none" && (
											<span className="text-xs text-muted-foreground">
												Use this when TLS is terminated upstream (e.g. a load
												balancer forwarding to port 443). The upstream must
												present a valid certificate for this domain.
											</span>
										)}
									</div>
								)}
								{f?.certificateType === "custom" && f?.https && (
									<div className="grid gap-1.5 sm:col-span-2">
										<Label>Certificate resolver</Label>
										<Input
											placeholder="myresolver"
											value={f?.customCertResolver ?? ""}
											onChange={(e) =>
												patchForm(deployTarget.serverId, {
													customCertResolver: e.target.value,
												})
											}
										/>
									</div>
								)}
								<div className="grid gap-1.5 sm:col-span-2">
									<Label>Identity provider</Label>
									<Select
										value={selectedProviderId}
										onValueChange={setSelectedProviderId}
										disabled={!hasProviders}
									>
										<SelectTrigger>
											<SelectValue placeholder="Select an OIDC provider">
												{selectedProviderId || ""}
											</SelectValue>
										</SelectTrigger>
										<SelectContent>
											{providers?.map((provider) => (
												<SelectItem
													key={provider.providerId}
													value={provider.providerId}
												>
													<div className="flex flex-col">
														<span className="font-medium">
															{provider.providerId}
														</span>
														<span className="text-xs text-muted-foreground">
															{provider.issuer}
														</span>
													</div>
												</SelectItem>
											))}
										</SelectContent>
									</Select>
									{providers && !hasProviders && (
										<p className="text-xs text-yellow-600 dark:text-yellow-500">
											Add an OIDC identity provider first.
										</p>
									)}
								</div>
							</div>

							{target?.callbackUrl && (
								<div className="grid gap-1.5">
									<Label>Callback URL</Label>
									<div className="flex gap-1">
										<Input
											readOnly
											value={target.callbackUrl}
											className="font-mono text-xs"
										/>
										<Button
											type="button"
											variant="ghost"
											size="icon"
											className="shrink-0 text-muted-foreground"
											aria-label="Copy callback URL"
											onClick={() => {
												navigator.clipboard.writeText(
													target.callbackUrl as string,
												);
												toast.success("Callback URL copied");
											}}
										>
											<Copy className="size-3.5" />
										</Button>
									</div>
									<p className="text-xs text-muted-foreground">
										Register it once in your IdP.
									</p>
								</div>
							)}
						</div>
					)}

					<DialogFooter>
						<Button variant="secondary" onClick={closeDialog}>
							<X />
							Cancel
						</Button>
						<Button
							isLoading={isSaving || isDeploying}
							disabled={
								!hasProviders || !selectedProviderId || !f?.host?.trim()
							}
							onClick={handleDeploy}
						>
							<Rocket />
							Deploy
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};
