import { createFileRoute, redirect } from "@tanstack/react-router";
import {
	ArrowRightLeft,
	Fingerprint,
	KeyRound,
	LogIn,
	Star,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Enable2FA } from "~/components/dashboard/settings/profile/enable-2fa";
import {
	AuthError,
	OnboardingLayout,
} from "~/components/layouts/onboarding-layout";
import { Button } from "~/components/ui/button";
import { authClient } from "~/lib/auth-client";
import { clearPricingSelection } from "~/lib/pricing-selection";
import {
	saveReauthContext,
	withSensitiveVerification,
} from "~/lib/sensitive-action";
import { api } from "~/utils/api";

export const Route = createFileRoute("/sign-in-requirement")({
	ssr: false,
	beforeLoad: async ({ context }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/" });
		}
	},
	component: SignInRequirement,
});

const DASHBOARD_PATH = "/projects";

function SignInRequirement() {
	const {
		data: status,
		isLoading,
		isError,
	} = api.user.signInRequirementStatus.useQuery();
	const { data: organizations } = api.organization.all.useQuery();
	const { mutateAsync: setDefault } = api.organization.setDefault.useMutation();
	const [isBusy, setIsBusy] = useState(false);
	const isUnblocked = !!status && (!status.block || !status.organization);

	useEffect(() => {
		if (isUnblocked) window.location.assign(DASHBOARD_PATH);
	}, [isUnblocked]);

	if (isError) {
		return (
			<OnboardingLayout title="Sign-in requirement">
				<AuthError>
					Could not load your sign-in status. Reload the page to try again.
				</AuthError>
			</OnboardingLayout>
		);
	}

	if (isLoading || !status?.block || !status.organization) {
		return (
			<OnboardingLayout title="Sign-in requirement" description="Loading..." />
		);
	}

	const blockedOrganization = status.organization;
	const otherOrganizations =
		organizations?.filter((org) => org.id !== blockedOrganization.id) ?? [];

	// better-auth issues a new session after 2FA setup or a passkey sign-in, and
	// Dokploy assigns it the default organization, so the blocked one is restored here.
	const returnToBlockedOrganization = async () => {
		const { data } = await authClient.getSession();
		if (!data) {
			window.location.assign("/");
			return;
		}
		if (data.user.id !== status.userId) {
			toast.error("You signed in with a different account.");
			window.location.assign(DASHBOARD_PATH);
			return;
		}
		await authClient.organization.setActive({
			organizationId: blockedOrganization.id,
		});
		window.location.assign(DASHBOARD_PATH);
	};

	const switchOrganization = async (organizationId: string) => {
		setIsBusy(true);
		const { error } = await authClient.organization.setActive({
			organizationId,
		});
		if (error) {
			toast.error(error.message || "Failed to switch organization");
			setIsBusy(false);
			return;
		}
		window.location.assign(DASHBOARD_PATH);
	};

	const makeDefault = async (organizationId: string) => {
		try {
			await setDefault({ organizationId });
			toast.success("Default organization updated");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Failed to update default",
			);
		}
	};

	const registerPasskey = async () => {
		setIsBusy(true);
		const result = await withSensitiveVerification(() =>
			authClient.passkey.addPasskey({}),
		);
		setIsBusy(false);
		if (result?.error) {
			toast.error(
				"code" in result.error && result.error.code === "SESSION_NOT_FRESH"
					? "Sign in again to register a passkey."
					: result.error.message || "Failed to register passkey",
			);
			return;
		}
		toast.success("Passkey registered. Now sign in with it.");
		await signInWithPasskey();
	};

	const signInWithPasskey = async () => {
		setIsBusy(true);
		const result = await authClient.signIn.passkey();
		if (result?.error) {
			toast.error(result.error.message || "Passkey sign-in failed");
			setIsBusy(false);
			return;
		}
		await returnToBlockedOrganization();
	};

	const signInWithSSO = async (providerId: string) => {
		setIsBusy(true);
		saveReauthContext({
			organizationId: blockedOrganization.id,
			userId: status.userId,
		});
		const { data, error } = await authClient.signIn.sso({
			providerId,
			callbackURL: DASHBOARD_PATH,
		});
		if (error || !data?.url) {
			toast.error(error?.message || "Failed to start SSO sign-in");
			setIsBusy(false);
			return;
		}
		window.location.href = data.url;
	};

	const signOut = async () => {
		clearPricingSelection();
		await authClient.signOut();
		window.location.assign("/");
	};

	const isPasskey = status.block === "PASSKEY_REQUIRED";

	return (
		<OnboardingLayout
			title={
				isPasskey ? "Passkey required" : "Two-factor authentication required"
			}
			description={
				isPasskey
					? `${blockedOrganization.name} only accepts sessions started with a passkey or with its SSO.`
					: `${blockedOrganization.name} requires two-factor authentication. Set it up to continue; it will be asked every time you sign in with your password.`
			}
			footer={
				<button type="button" onClick={signOut} disabled={isBusy}>
					Sign out
				</button>
			}
		>
			{isPasskey ? (
				<div className="flex flex-col gap-2">
					{status.enforceSSO ? (
						<p className="text-xs text-muted-foreground">
							Password and passkey sign-in are disabled on this server. Sign in
							with SSO to continue.
						</p>
					) : (
						<>
							{status.hasPasskey && (
								<Button onClick={signInWithPasskey} disabled={isBusy}>
									<KeyRound className="size-4" />
									Sign in with passkey
								</Button>
							)}
							{status.canChangeSignInFactors ? (
								<Button
									variant={status.hasPasskey ? "outline" : "default"}
									onClick={registerPasskey}
									disabled={isBusy}
								>
									<Fingerprint className="size-4" />
									{status.hasPasskey
										? "Register a new passkey"
										: "Register a passkey"}
								</Button>
							) : !status.hasPasskey || status.twoFactorEnabled ? (
								<p className="text-xs text-yellow-600 dark:text-yellow-500">
									{status.hasPasskey
										? "Lost your passkey? Sign in again with your password and authenticator code to register a new one."
										: "Sign in again with your password and authenticator code to register a passkey."}
								</p>
							) : null}
						</>
					)}
					{status.ssoProviderId && (
						<Button
							variant="outline"
							onClick={() => signInWithSSO(status.ssoProviderId as string)}
							disabled={isBusy}
						>
							<LogIn />
							Continue with SSO
						</Button>
					)}
				</div>
			) : status.canChangeSignInFactors ? (
				<div className="flex flex-col [&>button]:h-10 [&>button]:w-full [&>button]:text-sm">
					<Enable2FA onEnabled={returnToBlockedOrganization} />
				</div>
			) : (
				<div className="flex flex-col gap-2">
					<p className="text-xs text-yellow-600 dark:text-yellow-500">
						Another organization you belong to requires passkey sign-in. Sign in
						with your passkey to set up two-factor authentication.
					</p>
					<Button onClick={signInWithPasskey} disabled={isBusy}>
						<KeyRound className="size-4" />
						Sign in with passkey
					</Button>
				</div>
			)}

			{otherOrganizations.length > 0 && (
				<div className="flex flex-col gap-2">
					<span className="text-xs text-muted-foreground">
						Or continue in another organization
					</span>
					<div className="divide-y divide-border rounded-lg border border-border">
						{otherOrganizations.map((org) => (
							<div
								key={org.id}
								className="flex items-center justify-between gap-2 py-1.5 pr-1.5 pl-3"
							>
								<span className="truncate text-sm">{org.name}</span>
								<div className="flex shrink-0 gap-1">
									<Button
										variant="ghost"
										size="xs"
										onClick={() => makeDefault(org.id)}
										disabled={isBusy}
									>
										<Star />
										Make default
									</Button>
									<Button
										variant="outline"
										size="xs"
										onClick={() => switchOrganization(org.id)}
										disabled={isBusy}
									>
										<ArrowRightLeft />
										Switch
									</Button>
								</div>
							</div>
						))}
					</div>
				</div>
			)}
		</OnboardingLayout>
	);
}
