import { loadStripe } from "@stripe/stripe-js";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CreditCard, Plus } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import {
	calculatePriceHobby,
	calculatePriceStartup,
	STARTUP_SERVERS_INCLUDED,
} from "~/components/dashboard/settings/billing/show-billing";
import { RegionLabel } from "~/components/dashboard/settings/billing/show-cloud-servers";
import { resetPostHog } from "~/components/shared/analytics";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { authClient } from "~/lib/auth-client";
import {
	clearPricingSelection,
	readPricingSelection,
} from "~/lib/pricing-selection";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { OtherOrganizations } from "./other-organizations";
import { ScreenHeading, SectionLabel } from "./screen-heading";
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
}[] = [
	{ tier: "hobby", name: "Hobby", description: "1 server" },
	{
		tier: "startup",
		name: "Startup",
		description: `Up to ${STARTUP_SERVERS_INCLUDED} servers · RBAC`,
	},
];

const FEATURED_REGIONS = [["nyc3", "nyc1", "nyc2"], ["fra1", "ams3"], ["sgp1"]];

const closestFeaturedIndex = () => {
	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	if (/^(Europe|Africa)\//.test(timeZone)) return 1;
	if (/^(Asia|Australia|Pacific)\//.test(timeZone)) return 2;
	return 0;
};

const formatCents = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const Tile = ({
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
			"flex flex-col gap-0.5 rounded-lg border px-3.5 py-3 text-left transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
			selected
				? "border-border bg-foreground/[0.06]"
				: "border-border hover:bg-foreground/[0.03]",
			className,
		)}
	>
		{children}
	</button>
);

const Chip = ({
	selected,
	onClick,
	children,
}: {
	selected?: boolean;
	onClick: () => void;
	children: ReactNode;
}) => (
	<button
		type="button"
		aria-pressed={selected}
		onClick={onClick}
		className={cn(
			"flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
			selected
				? "border-border bg-foreground/[0.06] text-foreground"
				: "border-border text-muted-foreground hover:bg-foreground/[0.03] hover:text-foreground",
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
			className="w-fit text-xs text-muted-foreground transition-colors hover:text-foreground"
		>
			Sign out
		</button>
	);

	if (status && !canManageBilling) {
		return (
			<section className="flex flex-col gap-5">
				<ScreenHeading title="No plan yet">
					Ask an owner or admin to choose one.
				</ScreenHeading>
				<OtherOrganizations />
				{signOutLink}
			</section>
		);
	}

	return (
		<section className="flex flex-col gap-5">
			<ScreenHeading title="Choose a plan" />

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
				<Tile
					selected={choice === "cloud"}
					disabled={!isOwner}
					onSelect={() => setChoice("cloud")}
				>
					<span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
						Dokploy Cloud
						<span className="rounded-md border border-green-600/30 dark:border-green-500/30 bg-green-600/10 dark:bg-green-500/10 px-1.5 py-0.5 text-[11px] font-medium text-green-600 dark:text-green-500">
							Recommended
						</span>
					</span>
					<span className="text-xs text-muted-foreground">
						{isOwner
							? cheapestCents !== null
								? `Server included · from ${formatCents(cheapestCents)}/mo`
								: "Server included"
							: "Owner only"}
					</span>
				</Tile>
				<Tile
					selected={choice === "connect"}
					onSelect={() => setChoice("connect")}
				>
					<span className="text-sm font-medium text-foreground">
						Dokploy Connect
					</span>
					<span className="text-xs text-muted-foreground">
						Your server · from ${calculatePriceHobby(1, false).toFixed(2)}/mo
					</span>
				</Tile>
			</div>

			{choice === "cloud" ? (
				<>
					<div className="flex flex-col gap-2.5">
						<SectionLabel>Size</SectionLabel>
						<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
							{!sizes &&
								["s1", "s2", "s3", "s4"].map((key) => (
									<Skeleton key={key} className="h-[74px] rounded-lg" />
								))}
							{sizes?.map((plan) => (
								<Tile
									key={plan.id}
									selected={size === plan.id}
									disabled={!!region && !region.plans.includes(plan.id)}
									onSelect={() => setSize(plan.id)}
								>
									<span className="text-[13px] font-medium text-foreground">
										{plan.name}
									</span>
									<span className="text-[13px] tabular-nums text-foreground">
										{formatCents(plan.priceCents)}
										<span className="text-xs text-muted-foreground">/mo</span>
									</span>
									<span className="text-[11px] tabular-nums text-muted-foreground">
										{plan.cpus} vCPU · {plan.memoryGb} GB RAM
									</span>
								</Tile>
							))}
						</div>
					</div>

					<div className="flex flex-col gap-2.5">
						<SectionLabel>Region</SectionLabel>
						<div className="flex flex-wrap gap-1.5">
							{!dataCenters &&
								["r1", "r2", "r3"].map((key) => (
									<Skeleton key={key} className="h-7 w-28 rounded-md" />
								))}
							{shownRegions.map((dc) => (
								<Chip
									key={dc.id}
									selected={zone === dc.id}
									onClick={() => setZone(dc.id)}
								>
									<RegionLabel
										countryCode={dc.countryCode}
										name={dc.description}
									/>
								</Chip>
							))}
							{(dataCenters?.length ?? 0) > featuredRegions.length && (
								<button
									type="button"
									onClick={() => setShowAllRegions(!showAllRegions)}
									className="h-7 px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
								>
									{showAllRegions ? "Less" : "More"}
								</button>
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
						<Plus />
						{selectedSize
							? `Create server · ${formatCents(selectedSize.priceCents)}/mo`
							: "Create server"}
					</Button>
				</>
			) : (
				<div className="flex flex-col gap-2.5">
					<div className="flex items-center justify-between gap-4">
						<SectionLabel>Plan</SectionLabel>
						<div className="flex gap-1.5">
							<Chip selected={!isAnnual} onClick={() => setIsAnnual(false)}>
								Monthly
							</Chip>
							<Chip selected={isAnnual} onClick={() => setIsAnnual(true)}>
								Yearly −20%
							</Chip>
						</div>
					</div>
					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
										"flex items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-3",
										pickedTier === plan.tier &&
											"border-foreground ring-1 ring-foreground",
									)}
								>
									<div className="flex min-w-0 flex-col gap-0.5">
										<span className="text-sm font-medium text-foreground">
											{plan.name}
										</span>
										<span className="text-[13px] tabular-nums text-foreground">
											${price.toFixed(2)}
											<span className="text-xs text-muted-foreground">
												{isAnnual ? "/yr" : "/mo"}
											</span>
										</span>
										<span className="text-xs text-muted-foreground">
											{plan.description}
										</span>
									</div>
									<Button
										size="sm"
										variant={
											pickedTier && pickedTier !== plan.tier
												? "outline"
												: "default"
										}
										isLoading={loading === plan.tier}
										disabled={loading !== null || !productId}
										onClick={() => handleConnectCheckout(plan.tier)}
									>
										<CreditCard />
										Subscribe
									</Button>
								</div>
							);
						})}
					</div>
				</div>
			)}

			<p className="text-xs text-muted-foreground">
				Need SSO or an SLA?{" "}
				<a
					href="https://dokploy.com/contact"
					target="_blank"
					rel="noreferrer"
					className="text-foreground underline-offset-4 hover:underline"
				>
					Contact sales
				</a>
			</p>

			<OtherOrganizations />
			{signOutLink}
		</section>
	);
};
