import { format } from "date-fns";
import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { DialogFooter } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { api } from "~/utils/api";
import { DEFAULT_GITHUB_URL, resolveGithubBaseUrl } from "~/utils/github-utils";
import { AdvancedSection } from "../advanced-section";

export const AddGithubProviderForm = ({ onClose }: { onClose: () => void }) => {
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: session } = api.user.session.useQuery();
	const [manifest, setManifest] = useState("");
	const [isOrganization, setIsOrganization] = useState(false);
	const [organizationName, setOrganization] = useState("");
	const [githubUrl, setGithubUrl] = useState(DEFAULT_GITHUB_URL);

	const { baseUrl, error: githubUrlError } = resolveGithubBaseUrl(githubUrl);

	const randomString = () => Math.random().toString(36).slice(2, 8);

	useEffect(() => {
		const url = document.location.origin;
		const manifest = JSON.stringify(
			{
				redirect_url: `${origin}/api/providers/github/setup?organizationId=${activeOrganization?.id ?? ""}&userId=${session?.user?.id ?? ""}&githubUrl=${encodeURIComponent(baseUrl)}`,
				name: `Dokploy-${format(new Date(), "yyyy-MM-dd")}-${randomString()}`,
				url: origin,
				hook_attributes: {
					url: `${url}/api/deploy/github`,
				},
				callback_urls: [`${origin}/api/providers/github/setup`],
				public: false,
				request_oauth_on_install: true,
				default_permissions: {
					contents: "read",
					metadata: "read",
					emails: "read",
					pull_requests: "write",
				},
				default_events: ["pull_request", "push"],
			},
			null,
			4,
		);

		setManifest(manifest);
	}, [activeOrganization?.id, session?.user?.id, baseUrl]);

	return (
		<form
			action={
				isOrganization
					? `${baseUrl}/organizations/${organizationName}/settings/apps/new?state=gh_init:${activeOrganization?.id}:${session?.user?.id ?? ""}`
					: `${baseUrl}/settings/apps/new?state=gh_init:${activeOrganization?.id}:${session?.user?.id ?? ""}`
			}
			method="post"
			className="grid gap-4"
		>
			<input type="hidden" name="manifest" value={manifest} />
			<p className="text-xs text-muted-foreground">
				Dokploy creates a GitHub App on your account and installs it.{" "}
				<a
					href={
						isOrganization && organizationName
							? `${baseUrl}/organizations/${organizationName}/settings/installations`
							: `${baseUrl}/settings/installations`
					}
					className="underline underline-offset-2 hover:text-foreground"
					target="_blank"
					rel="noopener noreferrer"
				>
					Already have one?
				</a>
			</p>

			<div className="rounded-lg border border-border divide-y divide-border">
				<div className="flex items-center justify-between gap-4 px-4 py-2.5">
					<div className="min-w-0">
						<p className="text-sm font-medium">Organization</p>
						<p className="text-xs text-muted-foreground">
							Create the app on a GitHub organization
						</p>
					</div>
					<Switch
						checked={isOrganization}
						onCheckedChange={setIsOrganization}
					/>
				</div>
				{isOrganization && (
					<div className="px-4 py-3">
						<Input
							required
							placeholder="Organization name"
							value={organizationName}
							onChange={(e) => setOrganization(e.target.value)}
						/>
					</div>
				)}
			</div>

			<AdvancedSection hint="GitHub Enterprise">
				<div className="grid gap-2">
					<Label>GitHub URL</Label>
					<Input
						placeholder={DEFAULT_GITHUB_URL}
						value={githubUrl}
						onChange={(e) => setGithubUrl(e.target.value)}
					/>
					{githubUrlError ? (
						<span className="text-xs text-destructive">{githubUrlError}</span>
					) : (
						<span className="text-xs text-muted-foreground">
							Your instance URL, e.g. https://github.acme.com
						</span>
					)}
				</div>
			</AdvancedSection>

			<DialogFooter>
				<Button variant="secondary" type="button" onClick={onClose}>
					<X />
					Cancel
				</Button>
				<Button
					disabled={
						!!githubUrlError || (isOrganization && organizationName.length < 1)
					}
					type="submit"
				>
					<Plus />
					Create GitHub App
				</Button>
			</DialogFooter>
		</form>
	);
};
