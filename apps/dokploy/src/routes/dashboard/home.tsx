import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ShowHome } from "~/components/dashboard/home/show-home";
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

export const Route = createFileRoute("/dashboard/home")({
	validateSearch: (
		search: Record<string, unknown>,
	): { onboarding?: string } & PricingSearch => ({
		onboarding:
			typeof search.onboarding === "string" ? search.onboarding : undefined,
		...validatePricingSearch(search),
	}),
	loader: async ({ context }) => {
		await Promise.all([
			context.trpc.settings.isCloud.prefetch(),
			context.trpc.user.get.prefetch(),
			context.trpc.project.onboardingStatus.prefetch(),
		]);
	},
	component: Home,
});

function Home() {
	const navigate = useNavigate();
	const { onboarding, plan, interval } = Route.useSearch();
	const { data } = api.project.onboardingStatus.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCreateServers = !!permissions?.server.create;
	const { data: servers } = api.server.withSSHKey.useQuery(undefined, {
		enabled: isCloud === true,
	});
	const needsServer =
		isCloud === true && canCreateServers && servers?.length === 0;
	const utils = api.useUtils();
	const { mutateAsync: completeOnboarding } =
		api.project.completeOnboarding.useMutation();
	const [showWizard, setShowWizard] = useState<boolean | null>(null);
	const [wizardStep, setWizardStep] = useState<string | null>(null);

	useEffect(() => {
		if (!plan) return;
		const selection = parsePricingSelection({ plan, interval });
		if (selection) savePricingSelection(selection);
		navigate({
			to: "/dashboard/home",
			search: (prev) => ({ ...prev, plan: undefined, interval: undefined }),
			replace: true,
		});
	}, [plan, interval]);

	useEffect(() => {
		if (data && !data.requiresPlan) clearPricingSelection();
	}, [data?.requiresPlan]);

	useEffect(() => {
		if (showWizard === null && data) {
			const onboarding = isOnboardingActive() || data.shouldShowOnboarding;
			setShowWizard(onboarding || data.requiresPlan);
			if (onboarding) markOnboardingActive();
		}
	}, [data, showWizard]);

	// Email links land here with ?onboarding=connect|resume to reopen the setup.
	const linkedStep = onboarding ?? null;
	useEffect(() => {
		// Back from a cloud server checkout the server already exists while it is set up.
		if (!linkedStep || !data || (!needsServer && linkedStep !== "cloud"))
			return;
		setWizardStep(
			isOnboardingScreen(linkedStep)
				? linkedStep
				: (data.onboardingStep ?? "path"),
		);
		setShowWizard(true);
		navigate({ to: "/dashboard/home", search: {}, replace: true });
	}, [linkedStep, needsServer, data]);

	const closeWizard = async () => {
		await completeOnboarding();
		await utils.project.onboardingStatus.invalidate();
		clearOnboardingActive();
		setWizardStep(null);
		setShowWizard(false);
	};

	if (showWizard && isCloud) {
		return (
			<CloudOnboarding
				key={wizardStep ?? "saved"}
				initialStep={wizardStep ?? data?.onboardingStep}
				onClose={closeWizard}
			/>
		);
	}

	if (showWizard) {
		return <OnboardingWizard onClose={closeWizard} />;
	}

	return <ShowHome />;
}
