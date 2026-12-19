import { loadStripe } from "@stripe/stripe-js";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	ArrowDownUp,
	Building2,
	CheckIcon,
	Cpu,
	Feather,
	HardDrive,
	Info,
	type LucideIcon,
	MemoryStick,
	Rocket,
	Server,
	ShieldCheck,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import {
	calculatePriceHobby,
	calculatePriceStartup,
	STARTUP_SERVERS_INCLUDED,
} from "~/components/dashboard/settings/billing/show-billing";
import {
	EXTRA_BANDWIDTH_PRICE,
	RegionLabel,
} from "~/components/dashboard/settings/billing/show-cloud-servers";
import { resetPostHog } from "~/components/shared/analytics";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { authClient } from "~/lib/auth-client";
import {
	clearPricingSelection,
	readPricingSelection,
} from "~/lib/pricing-selection";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { OtherOrganizations } from "./other-organizations";
import { ScreenHeading } from "./screen-heading";
import { trackOnboarding } from "./track";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
	? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
	: null;

type Choice = "cloud" | "connect";
type Tier = "hobby" | "startup";

const CONNECT_PLANS: {
	tier: Tier;
	name: string;
	description: string;
	features: string[];
	recommended?: boolean;
}[] = [
	{
		tier: "hobby",
		name: "Hobby",
		description: "For individual developers",
		features: [
			"Setup 1 server",
			"Unlimited apps & databases",
			"2 environments",
			"Community support",
		],
	},
	{
		tier: "startup",
		name: "Startup",
		description: "For small to mid-size teams",
		recommended: true,
		features: [
			`Setup up to ${STARTUP_SERVERS_INCLUDED} servers`,
			"Unlimited users & environments",
			"Basic RBAC + 2FA",
			"Email & chat support",
		],
	},
];

const SIZE_ICONS: Record<string, LucideIcon> = {
	hobby: Feather,
	starter: Server,
	pro: Rocket,
	business: Building2,
};

const ENTERPRISE_FEATURES = [
	"SSO (OIDC and SAML)",
	"SCIM",
	"Audit logs",
	"Custom roles",
	"Unlimited servers",
	"MSA and SLA",
	"White labeling",
	"Priority support",
];

const CUSTOMER_LOGOS = [
	{ name: "iFood", src: "/customers/ifood.webp" },
	{ name: "Bandwidth", src: "/customers/bandwidth.webp" },
	{ name: "VNG", src: "/customers/vng.webp" },
	{ name: "Group-IB", src: "/customers/groupib.webp" },
];

const FEATURED_REGIONS = [["nyc3", "nyc1", "nyc2"], ["fra1", "ams3"], ["sgp1"]];

const closestFeaturedIndex = () => {
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	if (/^(Europe|Africa)\//.test(timeZone)) return 1;
	if (/^(Asia|Australia|Pacific)\//.test(timeZone)) return 2;
	return 0;
};

const formatCents = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const OptionCard = ({
	selected,
	disabled,
	onSelect,
	className,
	children,
}: {
	selected: boolean;
	disabled?: boolean;
	onSelect: () => void;
	className?: string;
	children: ReactNode;
}) => (
	<button
		type="button"
		aria-pressed={selected}
		disabled={disabled}
		onClick={onSelect}
		className={cn(
			"flex flex-col gap-1 rounded-2xl border p-5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
			selected ? "border-foreground bg-muted/40" : "hover:border-foreground/40",
			className,
		)}
	>
		{children}
	</button>
);

export const PlanScreen = () => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: status } = api.project.onboardingStatus.useQuery();
	const canManageBilling = status?.canManageBilling === true;
	const isOwner = status?.isOwner === true;

	const [preselected] = useState(readPricingSelection);
	const [choice, setChoice] = useState<Choice>(preselected?.choice ?? "cloud");
	const [isAnnual, setIsAnnual] = useState(
		preselected?.choice === "connect" && preselected.isAnnual,
	);
	const [size, setSize] = useState<string>(
		preselected?.choice === "cloud" ? preselected.size : "starter",
	);
	const pickedTier =
		preselected?.choice === "connect" ? preselected.tier : undefined;
	const [zone, setZone] = useState<string | null>(null);
	const [showAllRegions, setShowAllRegions] = useState(false);
	const [loading, setLoading] = useState<string | null>(null);

	useEffect(() => {
		if (status && !isOwner) setChoice("connect");
	}, [status, isOwner]);

	const { data: products } = api.stripe.getProducts.useQuery(undefined, {
		enabled: canManageBilling,
	});
	const { data: sizes } = api.cloudServer.getPlans.useQuery(undefined, {
		enabled: isOwner,
	});
	const { data: dataCenters } = api.cloudServer.getDataCenters.useQuery(
		undefined,
		{ enabled: isOwner },
	);
	const { mutateAsync: createCheckoutSession } =
		api.stripe.createCheckoutSession.useMutation();
	const { mutateAsync: purchaseCloudServer } =
		api.cloudServer.purchase.useMutation();

	const featured = FEATURED_REGIONS.map((slugs) =>
		slugs
			.map((slug) => dataCenters?.find((dc) => dc.id === slug))
			.find(Boolean),
	);
	const closest = featured[closestFeaturedIndex()] ?? featured.find(Boolean);

	useEffect(() => {
		if (zone || !closest) return;
		// The closest region may not offer the size picked on the pricing page.
		const offering =
			preselected?.choice === "cloud" && !closest.plans.includes(size)
				? (dataCenters?.find(
						(dc) =>
							dc.continent === closest.continent && dc.plans.includes(size),
					) ?? dataCenters?.find((dc) => dc.plans.includes(size)))
				: undefined;
		if (offering && !featured.includes(offering)) setShowAllRegions(true);
		setZone((offering ?? closest).id);
	}, [closest?.id]);

	const featuredRegions = featured.filter((dc) => dc !== undefined);
	const shownRegions = showAllRegions ? (dataCenters ?? []) : featuredRegions;
	const region = dataCenters?.find((dc) => dc.id === zone);
	const selectedSize = sizes?.find((plan) => plan.id === size);
	const cheapestCents = sizes?.length
		? Math.min(...sizes.map((plan) => plan.priceCents))
		: null;

	const handleConnectCheckout = async (tier: Tier) => {
		const productId =
			tier === "hobby" ? products?.hobbyProductId : products?.startupProductId;
		if (!productId) return;
		trackOnboarding("plan_chosen", {
			plan: tier,
			source: "onboarding",
			interval: isAnnual ? "year" : "month",
			...(preselected && {
				preselected: "true",
				changed: String(
					preselected.choice !== "connect" ||
						preselected.tier !== tier ||
						preselected.isAnnual !== isAnnual,
				),
			}),
		});
		setLoading(tier);
		try {
			const stripe = await stripePromise;
			const session = await createCheckoutSession({
				tier,
				productId,
				serverQuantity: tier === "startup" ? STARTUP_SERVERS_INCLUDED : 1,
				isAnnual,
				fromOnboarding: true,
			});
			await stripe?.redirectToCheckout({ sessionId: session.sessionId });
		} catch {
			toast.error("Error starting checkout");
			setLoading(null);
		}
	};

	const handleCloudCheckout = async () => {
		if (!selectedSize || !region) return;
		trackOnboarding("cloud_server_chosen", {
			plan: selectedSize.id,
			zone: region.id,
			...(preselected && {
				preselected: "true",
				changed: String(
					preselected.choice !== "cloud" ||
						preselected.size !== selectedSize.id,
				),
			}),
		});
		setLoading("cloud");
		try {
			const { url } = await purchaseCloudServer({
				plan: selectedSize.id,
				zone: region.id,
				fromOnboarding: true,
			});
			window.location.href = url;
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Error starting checkout",
			);
			setLoading(null);
		}
	};

	const signOut = async () => {
		clearPricingSelection();
		await authClient.signOut();
		resetPostHog();
		queryClient.clear();
		await navigate({ to: "/" });
	};

	const signOutLink = (
		<button
			type="button"
			onClick={signOut}
			className="w-fit text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
		>
			Sign out
		</button>
	);

	if (status && !canManageBilling) {
		return (
			<section className="flex flex-col gap-10">
				<ScreenHeading eyebrow="Billing" title="This organization has no plan.">
					Ask the owner or an admin to choose a plan in Settings → Billing.
				</ScreenHeading>
				<OtherOrganizations />
				{signOutLink}
			</section>
		);
	}

	return (
		<section className="flex flex-col gap-8">
			<ScreenHeading
				eyebrow="Get started"
				title="Where should your apps run?"
			/>

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<OptionCard
					selected={choice === "cloud"}
					disabled={!isOwner}
					onSelect={() => setChoice("cloud")}
					className="p-6"
				>
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-lg font-semibold">Dokploy Cloud</span>
						<span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white">
							Recommended
						</span>
					</div>
					<span className="text-sm text-muted-foreground">
						{isOwner
							? "No setup needed. Ready in a minute."
							: "Only the organization owner can create a cloud server."}
					</span>
					<span className="mt-3 text-sm font-medium">
						{cheapestCents !== null
							? `From ${formatCents(cheapestCents)}/mo, server included`
							: "Server included"}
					</span>
				</OptionCard>

				<OptionCard
					selected={choice === "connect"}
					onSelect={() => setChoice("connect")}
					className="p-6"
				>
					<span className="text-lg font-semibold">Dokploy Connect</span>
					<span className="text-sm text-muted-foreground">
						Bring your own server, from any provider.
					</span>
					<span className="mt-3 text-sm font-medium">
						From ${calculatePriceHobby(1, false).toFixed(2)}/mo per server
					</span>
				</OptionCard>
			</div>

			{choice === "cloud" ? (
				<div className="flex flex-col gap-6 rounded-2xl border p-6">
					<div className="flex flex-col gap-1">
						<span className="font-medium">Server size</span>
						<span className="text-sm text-muted-foreground">
							Every size includes all features and unlimited users.
						</span>
					</div>
					<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
						{!sizes &&
							["s1", "s2", "s3", "s4"].map((key) => (
								<Skeleton key={key} className="h-[184px] rounded-2xl" />
							))}
						{sizes?.map((plan) => {
							const Icon = SIZE_ICONS[plan.id] ?? Server;
							return (
								<OptionCard
									key={plan.id}
									selected={size === plan.id}
									disabled={!!region && !region.plans.includes(plan.id)}
									onSelect={() => setSize(plan.id)}
								>
									<span className="mb-2 flex size-9 items-center justify-center rounded-lg border bg-background">
										<Icon className="size-4" />
									</span>
									<span className="font-medium">{plan.name}</span>
									<span className="text-sm font-semibold tabular-nums">
										{formatCents(plan.priceCents)}/mo
									</span>
									<ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
										{[
											{ Icon: Cpu, label: `${plan.cpus} vCPU` },
											{ Icon: MemoryStick, label: `${plan.memoryGb} GB RAM` },
											{ Icon: HardDrive, label: `${plan.storageGb} GB disk` },
											{
												Icon: ArrowDownUp,
												label: `${plan.transferTb} TB transfer`,
												info: `Transfer above ${plan.transferTb} TB a month is billed at ${EXTRA_BANDWIDTH_PRICE} per GB.`,
											},
										].map(({ Icon: SpecIcon, label, info }) => (
											<li key={label} className="flex items-center gap-1.5">
												<SpecIcon className="size-3.5 shrink-0" />
												{label}
												{info && (
													<Tooltip>
														<TooltipTrigger asChild>
															<span>
																<Info className="size-3.5 shrink-0" />
															</span>
														</TooltipTrigger>
														<TooltipContent>{info}</TooltipContent>
													</Tooltip>
												)}
											</li>
										))}
									</ul>
								</OptionCard>
							);
						})}
					</div>

					<div className="flex flex-col gap-3">
						<span className="font-medium">Region</span>
						<div className="flex flex-wrap gap-2">
							{!dataCenters &&
								["r1", "r2", "r3"].map((key) => (
									<Skeleton key={key} className="h-9 w-36 rounded-lg" />
								))}
							{shownRegions.map((dc) => (
								<Button
									key={dc.id}
									variant={zone === dc.id ? "default" : "outline"}
									onClick={() => setZone(dc.id)}
								>
									<RegionLabel
										countryCode={dc.countryCode}
										name={dc.description}
									/>
									{dc.id === closest?.id && (
										<span className="text-xs opacity-70">· closest</span>
									)}
								</Button>
							))}
							{(dataCenters?.length ?? 0) > featuredRegions.length && (
								<Button
									variant="ghost"
									onClick={() => setShowAllRegions(!showAllRegions)}
								>
									{showAllRegions ? "Show less" : "Show more"}
								</Button>
							)}
						</div>
					</div>

					<Button
						className="w-fit"
						isLoading={loading === "cloud"}
						disabled={
							loading !== null ||
							!selectedSize ||
							!region?.plans.includes(selectedSize.id)
						}
						onClick={handleCloudCheckout}
					>
						{selectedSize
							? `Create server · ${formatCents(selectedSize.priceCents)}/mo`
							: "Create server"}
					</Button>
				</div>
			) : (
				<div className="flex flex-col gap-6 rounded-2xl border p-6">
					<div className="flex flex-wrap items-center justify-between gap-4">
						<span className="font-medium">Plan</span>
						<div className="flex rounded-lg border p-1">
							<Button
								size="sm"
								variant={isAnnual ? "ghost" : "secondary"}
								onClick={() => setIsAnnual(false)}
							>
								Monthly
							</Button>
							<Button
								size="sm"
								variant={isAnnual ? "secondary" : "ghost"}
								onClick={() => setIsAnnual(true)}
							>
								Yearly (20% off)
							</Button>
						</div>
					</div>
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{CONNECT_PLANS.map((plan) => {
							const price =
								plan.tier === "hobby"
									? calculatePriceHobby(1, isAnnual)
									: calculatePriceStartup(STARTUP_SERVERS_INCLUDED, isAnnual);
							const productId =
								plan.tier === "hobby"
									? products?.hobbyProductId
									: products?.startupProductId;
							return (
								<div
									key={plan.tier}
									className={cn(
										"flex flex-col justify-between gap-6 rounded-2xl border p-6",
										pickedTier === plan.tier &&
											"border-foreground ring-1 ring-foreground",
									)}
								>
									<div className="flex flex-col gap-1">
										<div className="flex items-center gap-2">
											<span className="font-medium">{plan.name}</span>
											{plan.recommended && (
												<span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white">
													Recommended
												</span>
											)}
										</div>
										<span className="text-sm text-muted-foreground">
											{plan.description}
										</span>
										<span className="mt-3 text-3xl font-semibold tabular-nums">
											${price.toFixed(2)}
											<span className="text-sm font-normal text-muted-foreground">
												{isAnnual ? " /yr" : " /mo"}
											</span>
										</span>
										<ul className="mt-3 flex flex-col gap-1.5">
											{plan.features.map((feature) => (
												<li
													key={feature}
													className="flex items-center gap-2 text-sm text-muted-foreground"
												>
													<CheckIcon className="size-3.5 shrink-0" />
													{feature}
												</li>
											))}
										</ul>
									</div>
									<Button
										variant={
											pickedTier && pickedTier !== plan.tier
												? "outline"
												: "default"
										}
										isLoading={loading === plan.tier}
										disabled={loading !== null || !productId}
										onClick={() => handleConnectCheckout(plan.tier)}
									>
										Subscribe
									</Button>
								</div>
							);
						})}
					</div>
				</div>
			)}

			<div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
				<span className="text-sm text-muted-foreground">Used by teams at</span>
				{CUSTOMER_LOGOS.map((logo) => (
					<img
						key={logo.name}
						src={logo.src}
						alt={logo.name}
						className="h-6 w-auto opacity-70 invert dark:invert-0"
					/>
				))}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5">
				<div className="flex items-start gap-4">
					<span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
						<ShieldCheck className="size-5" />
					</span>
					<div className="flex flex-col gap-2">
						<div className="flex items-center gap-2">
							<span className="font-semibold">Enterprise</span>
							<Badge variant="outline">Cloud or self-hosted</Badge>
						</div>
						<span className="text-sm text-muted-foreground">
							For teams that need security reviews, compliance and a contract.
						</span>
						<div className="flex flex-wrap gap-1.5">
							{ENTERPRISE_FEATURES.map((feature) => (
								<Badge key={feature} variant="secondary">
									{feature}
								</Badge>
							))}
						</div>
					</div>
				</div>
				<Button variant="outline" asChild>
					<a
						href="https://dokploy.com/contact"
						target="_blank"
						rel="noreferrer"
					>
						Contact sales
					</a>
				</Button>
			</div>

			<p className="-mt-4 text-sm text-muted-foreground">
				Agency or certified partner?{" "}
				<a
					href="https://dokploy.com/contact"
					target="_blank"
					rel="noreferrer"
					className="font-medium text-foreground underline underline-offset-4"
				>
					Contact the partner team
				</a>
			</p>

			<OtherOrganizations />
			{signOutLink}
		</section>
	);
};
