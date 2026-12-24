import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import {
	AuthError,
	OnboardingLayout,
} from "~/components/layouts/onboarding-layout";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { authClient } from "~/lib/auth-client";
import { decodeMcpRequest } from "~/lib/mcp-oauth";
import { withSensitiveVerification } from "~/lib/sensitive-action";
import { api } from "~/utils/api";

export const Route = createFileRoute("/mcp-consent")({
	ssr: false,
	validateSearch: (search: Record<string, unknown>): { mcp?: string } => ({
		mcp: typeof search.mcp === "string" ? search.mcp : undefined,
	}),
	beforeLoad: async ({ context, search }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/", search: { mcp: search.mcp } });
		}
	},
	component: McpConsent,
});

const ERROR_MESSAGES: Record<string, string> = {
	TWO_FACTOR_REQUIRED:
		"This organization requires two-factor authentication. Set it up in Dokploy and connect again.",
	PASSKEY_REQUIRED:
		"This organization requires signing in with a passkey. Sign in with it and connect again.",
	invalid_signature:
		"This request expired. Go back to the app and connect again.",
};

const RESTART_MESSAGE =
	"The connection could not be completed. Go back to the app and connect again.";

const getHost = (url: string | null) => {
	try {
		return url ? new URL(url).host || url : null;
	} catch {
		return url;
	}
};

function McpConsent() {
	const { mcp } = Route.useSearch();
	const query = decodeMcpRequest(mcp);
	const params = new URLSearchParams(query ?? "");
	const clientId = params.get("client_id") ?? "";
	const redirectHost = getHost(params.get("redirect_uri"));

	const { data: client, isLoading } = api.mcp.client.useQuery(
		{ clientId },
		{ enabled: !!clientId },
	);
	const { data: organizations } = api.organization.all.useQuery();
	const { data: active } = api.organization.active.useQuery();
	const [selectedId, setSelectedId] = useState<string>();
	const [pending, setPending] = useState<"allow" | "deny" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const organizationId = selectedId ?? active?.id ?? organizations?.[0]?.id;

	if (!query || (!isLoading && !client)) {
		return (
			<OnboardingLayout title="Connect an app">
				<AuthError>
					This connection request is not valid. Go back to the app and connect
					again.
				</AuthError>
			</OnboardingLayout>
		);
	}

	const respond = async (accept: boolean) => {
		setPending(accept ? "allow" : "deny");
		setError(null);
		try {
			if (accept && organizationId !== active?.id) {
				const { error } = await authClient.organization.setActive({
					organizationId,
				});
				if (error) throw new Error(error.message);
			}
			const { data, error } = await withSensitiveVerification(() =>
				authClient.$fetch<{ url?: string }>("/oauth2/consent", {
					method: "POST",
					body: { accept, oauth_query: query },
				}),
			);
			if (error) {
				const { message, error: code } = error as {
					message?: string;
					error?: string;
				};
				throw new Error(
					ERROR_MESSAGES[message ?? code ?? ""] ?? message ?? RESTART_MESSAGE,
				);
			}
			if (!data?.url) throw new Error(RESTART_MESSAGE);
			window.location.assign(data.url);
		} catch (error) {
			setError(
				error instanceof Error && error.message
					? error.message
					: RESTART_MESSAGE,
			);
			setPending(null);
		}
	};

	return (
		<OnboardingLayout
			title={`Connect ${client?.name || "an app"} to Dokploy?`}
			description="It will be able to view, change and deploy what you can in the organization you choose."
		>
			<div className="flex flex-col gap-5">
				{error && <AuthError>{error}</AuthError>}
				<div className="flex flex-col gap-2">
					<Label htmlFor="mcp-organization">Organization</Label>
					<Select value={organizationId ?? ""} onValueChange={setSelectedId}>
						<SelectTrigger id="mcp-organization">
							<SelectValue placeholder="Select an organization" />
						</SelectTrigger>
						<SelectContent>
							{organizations?.map((organization) => (
								<SelectItem key={organization.id} value={organization.id}>
									{organization.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<p className="text-[13px] text-muted-foreground">
					The app chose its own name, so check where you will be sent:{" "}
					<span className="break-all font-mono text-foreground">
						{redirectHost}
					</span>
					. Only continue if you started this. You can disconnect it later in
					your profile.
				</p>
				<div className="grid grid-cols-2 gap-2">
					<Button
						variant="outline"
						onClick={() => respond(false)}
						isLoading={pending === "deny"}
						disabled={!!pending}
					>
						Cancel
					</Button>
					<Button
						onClick={() => respond(true)}
						isLoading={pending === "allow"}
						disabled={!!pending || !organizationId || !client}
					>
						Allow
					</Button>
				</div>
			</div>
		</OnboardingLayout>
	);
}
