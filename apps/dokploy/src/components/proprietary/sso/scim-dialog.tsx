"use client";

import copy from "copy-to-clipboard";
import { Copy, Sparkles, Trash2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { api } from "~/utils/api";
import { useUrl } from "~/utils/hooks/use-url";

interface Props {
	children: ReactNode;
}

export const ScimDialog = ({ children }: Props) => {
	const utils = api.useUtils();
	const baseURL = useUrl();
	const [open, setOpen] = useState(false);
	const [newProviderId, setNewProviderId] = useState("");
	const [justCreatedToken, setJustCreatedToken] = useState<{
		providerId: string;
		token: string;
	} | null>(null);

	const { data: providers = [], isPending } = api.scim.listProviders.useQuery(
		undefined,
		{ enabled: open },
	);
	const { mutateAsync: generateToken, isPending: isGenerating } =
		api.scim.generateToken.useMutation();
	const { mutateAsync: deleteProvider, isPending: isDeleting } =
		api.scim.deleteProvider.useMutation();

	const scimUrl = `${baseURL || "{baseURL}"}/api/auth/scim/v2`;

	const handleGenerate = async () => {
		const providerId = newProviderId.trim().toLowerCase();
		if (!providerId) return;
		try {
			const result = await generateToken({ providerId });
			setJustCreatedToken({
				providerId: result.providerId,
				token: result.scimToken,
			});
			setNewProviderId("");
			await utils.scim.listProviders.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to generate SCIM token",
			);
		}
	};

	const handleDelete = async (providerId: string) => {
		try {
			await deleteProvider({ providerId });
			toast.success("SCIM provider removed");
			await utils.scim.listProviders.invalidate();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to delete SCIM provider",
			);
		}
	};

	const handleCopy = (value: string, label: string) => {
		copy(value);
		toast.success(`${label} copied`);
	};

	const handleOpenChange = (next: boolean) => {
		setOpen(next);
		if (!next) setJustCreatedToken(null);
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger asChild>{children}</DialogTrigger>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>SCIM provisioning</DialogTitle>
				</DialogHeader>
				<div className="grid gap-4">
					<div className="grid gap-1.5">
						<Label>Endpoint URL</Label>
						<div className="flex items-center gap-2">
							<Input readOnly value={scimUrl} className="font-mono text-xs" />
							<Button
								variant="ghost"
								size="icon"
								className="shrink-0 text-muted-foreground"
								aria-label="Copy endpoint URL"
								onClick={() => handleCopy(scimUrl, "Endpoint URL")}
								disabled={!baseURL}
							>
								<Copy className="size-3.5" />
							</Button>
						</div>
					</div>

					{justCreatedToken && (
						<div className="grid gap-1.5">
							<Label>Token for {justCreatedToken.providerId}</Label>
							<div className="flex items-center gap-2">
								{/* ph-no-capture keeps the token out of session replay. */}
								<Input
									readOnly
									value={justCreatedToken.token}
									className="ph-no-capture font-mono text-xs"
								/>
								<Button
									variant="ghost"
									size="icon"
									className="shrink-0 text-muted-foreground"
									aria-label="Copy token"
									onClick={() =>
										handleCopy(justCreatedToken.token, "Bearer token")
									}
								>
									<Copy className="size-3.5" />
								</Button>
							</div>
							<p className="text-xs text-yellow-600 dark:text-yellow-500">
								Copy it now, it won't be shown again.
							</p>
						</div>
					)}

					<div className="grid gap-1.5">
						<Label>New provider</Label>
						<div className="flex gap-2">
							<Input
								value={newProviderId}
								onChange={(e) => setNewProviderId(e.target.value)}
								placeholder="okta, entra, jumpcloud"
								className="font-mono text-sm"
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										void handleGenerate();
									}
								}}
							/>
							<Button
								onClick={handleGenerate}
								disabled={!newProviderId.trim()}
								isLoading={isGenerating}
							>
								<Sparkles />
								Generate token
							</Button>
						</div>
					</div>

					{isPending ? (
						<p className="text-xs text-muted-foreground">Loading providers…</p>
					) : providers.length === 0 ? (
						<p className="text-xs text-muted-foreground">
							No SCIM providers yet.
						</p>
					) : (
						<div className="divide-y divide-border rounded-lg border border-border">
							{providers.map((provider) => (
								<div
									key={provider.id}
									className="flex items-center gap-2 px-4 py-2"
								>
									<span className="flex-1 font-mono text-sm">
										{provider.providerId}
									</span>
									<DialogAction
										title="Remove SCIM provider"
										description={`Remove "${provider.providerId}"? Provisioned users stay, but the IdP can no longer sync.`}
										type="destructive"
										onClick={() => handleDelete(provider.providerId)}
									>
										<Button
											variant="outline"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Remove"
											disabled={isDeleting}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</DialogAction>
								</div>
							))}
						</div>
					)}
				</div>
				<DialogFooter>
					<Button variant="ghost" onClick={() => handleOpenChange(false)}>
						<X />
						Close
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
