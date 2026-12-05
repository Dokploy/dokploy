import { type NavigateOptions, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { isOnboardingScreen, type OnboardingScreen } from "~/lib/onboarding";
import { api } from "~/utils/api";
import { clearOnboardingActive } from "../onboarding-lock";
import { OnboardingShell } from "../onboarding-shell";
import { CloudServerScreen } from "./cloud-server-screen";
import { ConnectScreen } from "./connect-screen";
import { DeployScreen, type OnboardingProject } from "./deploy-screen";
import { PathScreen } from "./path-screen";
import { PlanScreen } from "./plan-screen";
import { ProviderScreen } from "./provider-screen";
import { trackOnboarding } from "./track";

const STEPS = ["Choose a plan", "Get a server", "Connect it", "Ship something"];
const STEP_INDEX: Record<OnboardingScreen, number> = {
	plan: 0,
	path: 1,
	provider: 1,
	connect: 2,
	cloud: 2,
	deploy: 3,
};

const parseStep = (step: string | null | undefined) => {
	const [screen, provider] = (step ?? "").split(":");
	return {
		screen: isOnboardingScreen(screen) ? screen : ("path" as const),
		provider: provider || "hostinger",
	};
};

interface Props {
	initialStep?: string | null;
	onClose: () => Promise<void>;
}

export const CloudOnboarding = ({ initialStep, onClose }: Props) => {
	const navigate = useNavigate();
	const initial = parseStep(initialStep);
	const [screen, setScreen] = useState<OnboardingScreen>(initial.screen);
	const [provider, setProvider] = useState(initial.provider);
	const [isLeaving, setIsLeaving] = useState(false);

	const utils = api.useUtils();
	const { mutate: saveStep } = api.project.saveOnboardingStep.useMutation();
	// The first deploy ends the onboarding: a reload after it lands on the
	// dashboard instead of reopening this wizard.
	const { mutate: completeOnboarding } =
		api.project.completeOnboarding.useMutation();
	const { data: servers } = api.server.withSSHKey.useQuery();
	const hasServer = (servers?.length ?? 0) > 0;

	useEffect(() => {
		saveStep({ step: screen === "provider" ? `provider:${provider}` : screen });
	}, [screen, provider]);

	const { data: status } = api.project.onboardingStatus.useQuery();

	useEffect(() => {
		if (!status) return;
		// The cloud screen waits for the server's payment to land, which is what lifts requiresPlan.
		if (status.requiresPlan && screen !== "plan" && screen !== "cloud") {
			setScreen("plan");
		} else if (!status.requiresPlan && screen === "plan") {
			setScreen("path");
		}
	}, [status?.requiresPlan]);

	useEffect(() => {
		if (hasServer && (screen === "path" || screen === "provider")) {
			setScreen("connect");
		}
	}, [hasServer]);

	const leave = async (destination: NavigateOptions) => {
		if (isLeaving) return;
		setIsLeaving(true);
		await onClose();
		await navigate(destination);
	};

	const finish = (project?: OnboardingProject) =>
		leave(
			project?.projectId && project.environmentId
				? {
						to: "/dashboard/project/$projectId/environment/$environmentId",
						params: {
							projectId: project.projectId,
							environmentId: project.environmentId,
						},
					}
				: { to: "/dashboard/home" },
		);

	const skip = () => {
		if (screen === "deploy") {
			trackOnboarding("first_deploy_option_chosen", { option: "skip" });
		} else {
			trackOnboarding("onboarding_path_chosen", { path: "look_around" });
		}
		finish();
	};

	return (
		<OnboardingShell
			steps={STEPS.map((title) => ({ id: title, title }))}
			currentIndex={STEP_INDEX[screen]}
			onSkip={screen === "plan" || screen === "cloud" ? undefined : skip}
			skipLabel={screen === "deploy" ? "Skip for now" : "Look around first"}
		>
			{screen === "path" && (
				<PathScreen
					onHaveServer={() => {
						trackOnboarding("onboarding_path_chosen", { path: "have" });
						setScreen("connect");
					}}
					onNeedServer={() => {
						trackOnboarding("onboarding_path_chosen", { path: "need" });
						setScreen("provider");
					}}
					onSkip={skip}
				/>
			)}
			{screen === "plan" && <PlanScreen />}
			{screen === "provider" && (
				<ProviderScreen
					provider={provider}
					onProviderChange={setProvider}
					onBack={() => setScreen("path")}
					onContinue={() => setScreen("connect")}
				/>
			)}
			{screen === "connect" && (
				<ConnectScreen
					onBack={() => setScreen("path")}
					onConnected={async () => {
						await Promise.all([
							utils.server.withSSHKey.invalidate(),
							utils.stripe.getBillingStatus.invalidate(),
							utils.project.onboardingStatus.invalidate(),
						]);
						setScreen("deploy");
					}}
				/>
			)}
			{screen === "cloud" && (
				<CloudServerScreen
					onReady={async () => {
						await Promise.all([
							utils.server.withSSHKey.invalidate(),
							utils.project.onboardingStatus.invalidate(),
						]);
						setScreen("deploy");
					}}
				/>
			)}
			{screen === "deploy" && (
				<DeployScreen
					onFinish={finish}
					onDeployed={() => {
						clearOnboardingActive();
						completeOnboarding();
					}}
				/>
			)}
		</OnboardingShell>
	);
};
