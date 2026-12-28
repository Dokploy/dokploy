import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ImpersonationBar } from "~/components/dashboard/impersonation/impersonation-bar";
import { CloudOnboarding } from "~/components/dashboard/onboarding/cloud/cloud-onboarding";
import {
	clearOnboardingActive,
	isOnboardingActive,
	markOnboardingActive,
} from "~/components/dashboard/onboarding/onboarding-lock";
import { OnboardingWizard } from "~/components/dashboard/onboarding/onboarding-wizard";
import { isOnboardingScreen } from "~/lib/onboarding";
import {
	clearPricingSelection,
	type PricingSearch,
	parsePricingSelection,
	savePricingSelection,
	validatePricingSearch,
} from "~/lib/pricing-selection";
import { api } from "~/utils/api";

export const Route = createFileRoute("/onboarding")({
	ssr: false,
	validateSearch: (
		search: Record<string, unknown>,
	): {
		onboarding?: string;
		signup?: string;
		error?: string;
	} & PricingSearch => ({
		onboarding:
			typeof search.onboarding === "string" ? search.onboarding : undefined,
		signup: typeof search.signup === "string" ? search.signup : undefined,
		error: typeof search.error === "string" ? search.error : undefined,
		...validatePricingSearch(search),
	}),
	beforeLoad: async ({ context, search }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			// An expired verification link lands here with ?error=; the login page shows it.
			throw redirect({
				to: "/",
				search: search.error ? { error: search.error } : {},
			});
		}
		const currentUser = await context.trpc.user.get.fetch().catch(() => null);
		if (currentUser?.signInBlock) {
			throw redirect({ to: "/sign-in-requirement" });
		}
		const status = await context.trpc.project.onboardingStatus
			.fetch()
			.catch(() => null);
		const selection = parsePricingSelection(search);
		if (selection && status?.requiresPlan) savePricingSelection(selection);
		if (
			!search.onboarding &&
			!isOnboardingActive() &&
			!status?.shouldShowOnboarding &&
			!status?.requiresPlan
		) {
			throw redirect({ to: "/projects" });
		}
	},
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.settings.isCloud.prefetch(),
			context.trpc.user.get.prefetch(),
		]);
	},
	component: Onboarding,
});

function Onboarding() {
	const navigate = useNavigate();
	const { onboarding, plan } = Route.useSearch();
	const { data } = api.project.onboardingStatus.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: haveRootAccess } = api.user.haveRootAccess.useQuery();
	const { data: servers } = api.server.withSSHKey.useQuery(undefined, {
		enabled: isCloud === true,
	});
	const needsServer =
		isCloud === true && !!permissions?.server.create && servers?.length === 0;
	const utils = api.useUtils();
	const { mutateAsync: completeOnboarding } =
		api.project.completeOnboarding.useMutation();
	const [wizardStep, setWizardStep] = useState<string | null>(null);

	useEffect(() => {
		if (!plan) return;
		navigate({
			to: "/onboarding",
			search: (prev) => ({ ...prev, plan: undefined, interval: undefined }),
			replace: true,
		});
	}, [plan]);

	useEffect(() => {
		if (data && !data.requiresPlan) clearPricingSelection();
	}, [data?.requiresPlan]);

	useEffect(() => {
		if (data && (isOnboardingActive() || data.shouldShowOnboarding)) {
			markOnboardingActive();
		}
	}, [data]);

	// Email links land here with ?onboarding=connect|resume to reopen the setup.
	useEffect(() => {
		if (!onboarding || !data) return;
		if (
			isCloud === undefined ||
			(isCloud && (!permissions || (permissions.server.create && !servers)))
		)
			return;
		// Back from a cloud server checkout the server already exists while it is set up.
		if (needsServer || onboarding === "cloud") {
			markOnboardingActive();
			setWizardStep(
				isOnboardingScreen(onboarding)
					? onboarding
					: (data.onboardingStep ?? "path"),
			);
		} else if (!data.shouldShowOnboarding && !data.requiresPlan) {
			navigate({ to: "/projects", replace: true });
			return;
		}
		navigate({ to: "/onboarding", search: {}, replace: true });
	}, [onboarding, needsServer, data, isCloud, permissions, servers]);

	const closeWizard = async () => {
		await completeOnboarding();
		await utils.project.onboardingStatus.invalidate();
		clearOnboardingActive();
		setWizardStep(null);
	};

	if (!data || isCloud === undefined) return null;

	return (
		<>
			{isCloud ? (
				<CloudOnboarding
					key={wizardStep ?? "saved"}
					initialStep={wizardStep ?? data.onboardingStep}
					onClose={closeWizard}
				/>
			) : (
				<OnboardingWizard onClose={closeWizard} />
			)}
			{/* Support impersonating a user who has not picked a plan lands here and needs a way back. */}
			{haveRootAccess === true && <ImpersonationBar />}
		</>
	);
}
