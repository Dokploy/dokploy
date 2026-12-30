import { loadStripe } from "@stripe/stripe-js";
import { Link, useLocation } from "@tanstack/react-router";
import clsx from "clsx";
import {
	AlertTriangle,
	Bell,
	CheckIcon,
	CreditCard,
	FileText,
	Loader2,
	Mail,
	MinusIcon,
	PlusIcon,
	Server,
	Settings,
	ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { NumberInput } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Progress } from "~/components/ui/progress";
import { Switch } from "~/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { api } from "~/utils/api";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
	? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
	: null;

/** Precio legacy / Hobby: $4.50/mo primer servidor, $3.50 siguientes; anual $45.90 primero, $35.70 siguientes. */
export const calculatePrice = (count: number, isAnnual = false) => {
	if (isAnnual) {
		if (count <= 1) return 45.9;
		return 35.7 * count;
	}
	if (count <= 1) return 4.5;
	return count * 3.5;
};

/** Hobby: $4.50/mo per server; annual 20% off = $43.20/yr per server (4.5 * 12 * 0.8). */
export const calculatePriceHobby = (count: number, isAnnual = false) => {
	const perServerMonthly = 4.5;
	const perServerAnnual = 43.2; // 4.5 * 12 * 0.8
	return isAnnual ? count * perServerAnnual : count * perServerMonthly;
};

/** Startup: 3 servers included ($15/mo); extra servers $4.50/mo each. Annual 20% off. */
export const STARTUP_SERVERS_INCLUDED = 3;
export const calculatePriceStartup = (count: number, isAnnual = false) => {
	const baseMonthly = 15;
	const extraMonthly = 4.5;
	const baseAnnual = 144; // 15 * 12 * 0.8
	const extraAnnual = 43.2; // 4.5 * 12 * 0.8, consistent with Hobby annual
	if (count <= STARTUP_SERVERS_INCLUDED)
		return isAnnual ? baseAnnual : baseMonthly;
	return isAnnual
		? baseAnnual + (count - STARTUP_SERVERS_INCLUDED) * extraAnnual
		: baseMonthly + (count - STARTUP_SERVERS_INCLUDED) * extraMonthly;
};

const navigationItems = [
	{
		name: "Subscription",
		href: "/dashboard/settings/billing",
		icon: CreditCard,
	},
	{
		name: "Cloud Servers",
		href: "/dashboard/settings/cloud-servers",
		icon: Server,
	},
	{
		name: "Invoices",
		href: "/dashboard/settings/invoices",
		icon: FileText,
	},
] as const;

export const ShowBilling = () => {
	const { pathname } = useLocation();
	const { data: servers } = api.server.count.useQuery();
	const { data: admin } = api.user.get.useQuery();
	const { data: billingStatus } = api.stripe.getBillingStatus.useQuery();
	const { data, isPending } = api.stripe.getProducts.useQuery();
	const { mutateAsync: createCheckoutSession } =
		api.stripe.createCheckoutSession.useMutation();

	const { mutateAsync: createCustomerPortalSession } =
		api.stripe.createCustomerPortalSession.useMutation();
	const { mutateAsync: upgradeSubscription, isPending: isUpgrading } =
		api.stripe.upgradeSubscription.useMutation();
	const { mutateAsync: updateInvoiceNotifications } =
		api.stripe.updateInvoiceNotifications.useMutation();
	const utils = api.useUtils();
	const [hobbyServerQuantity, setHobbyServerQuantity] = useState(1);
	const [startupServerQuantity, setStartupServerQuantity] = useState(
		STARTUP_SERVERS_INCLUDED,
	);
	const [isAnnual, setIsAnnual] = useState(false);
	const [upgradeTier, setUpgradeTier] = useState<"hobby" | "startup" | null>(
		null,
	);
	const [upgradeServerQty, setUpgradeServerQty] = useState(3);
	/** Billing interval in the upgrade/update form; synced to current when data loads. */
	const [updateFormAnnual, setUpdateFormAnnual] = useState(false);

	useEffect(() => {
		if (data?.isAnnualCurrent !== undefined) {
			setUpdateFormAnnual(data.isAnnualCurrent);
		}
	}, [data?.isAnnualCurrent]);

	const handleCheckout = async (
		tier: "legacy" | "hobby" | "startup",
		productId: string,
	) => {
		const stripe = await stripePromise;
		const serverQuantity =
			tier === "startup"
				? startupServerQuantity
				: tier === "hobby"
					? hobbyServerQuantity
					: hobbyServerQuantity;
		if (data && data.subscriptions.length === 0) {
			createCheckoutSession({
				tier,
				productId,
				serverQuantity,
				isAnnual,
			})
				.then(async (session) => {
					await stripe?.redirectToCheckout({
						sessionId: session.sessionId,
					});
				})
				.catch((error) => toast.error(error.message));
		}
	};

	const useNewPricing = data?.hobbyProductId && data?.startupProductId;
	const products = data?.products.filter((product) => {
		// @ts-expect-error
		const interval = product?.default_price?.recurring?.interval;
		return isAnnual ? interval === "year" : interval === "month";
	});

	const isEnterpriseCloud = admin?.user.isEnterpriseCloud ?? false;
	const canSubscribe =
		!isEnterpriseCloud &&
		(data?.subscriptions?.length ?? 0) === 0 &&
		!billingStatus?.hasPaymentIssue;
	const maxServers = admin?.user.serversQuantity ?? 1;
	const percentage = ((servers ?? 0) / maxServers) * 100;
	const safePercentage = Math.min(percentage, 100);

	return (
		<div className="flex w-full flex-col gap-6">
			<div className="flex w-full flex-col gap-4">
				{!isEnterpriseCloud && billingStatus && billingStatus.plan && (
					<div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 max-w-2xl">
						<div className="flex items-center gap-3">
							<CreditCard className="h-5 w-5 text-primary shrink-0" />
							<div className="flex flex-col">
								<div className="flex items-center gap-2">
									<span className="text-sm font-medium">Current plan</span>
									<Badge className="capitalize" variant="secondary">
										{billingStatus.plan}
									</Badge>
									<Badge variant="outline">
										{billingStatus.isAnnual ? "Annual" : "Monthly"}
									</Badge>
								</div>
								<span className="text-sm text-muted-foreground">
									You're subscribed and billed automatically.
								</span>
							</div>
						</div>
						{admin?.user.stripeCustomerId && (
							<div className="flex flex-wrap items-center gap-2">
								<Button
									size="sm"
									variant="secondary"
									onClick={async () => {
										const session = await createCustomerPortalSession();
										window.open(session.url);
									}}
								>
									<Settings />
									Manage Subscription
								</Button>
							</div>
						)}
					</div>
				)}
				{!isEnterpriseCloud &&
					billingStatus?.hasPaymentIssue &&
					admin?.user.stripeCustomerId && (
						<div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4 max-w-2xl">
							<div className="flex items-center gap-3">
								<AlertTriangle className="h-5 w-5 text-destructive shrink-0" />
								<div className="flex flex-col">
									<span className="text-sm font-medium">Payment failed</span>
									<span className="text-sm text-muted-foreground">
										We couldn't charge your last invoice. Update your payment
										method to reactivate your servers.
									</span>
								</div>
							</div>
							<Button
								size="sm"
								onClick={async () => {
									const session = await createCustomerPortalSession();
									window.open(session.url);
								}}
							>
								Update payment method
							</Button>
						</div>
					)}
				{(admin?.user.stripeSubscriptionId || isEnterpriseCloud) && (
					<div className="flex max-w-2xl flex-col gap-2 rounded-lg border border-border p-4">
						<div className="flex items-baseline justify-between gap-3">
							<span className="text-sm font-medium">Servers</span>
							<span className="text-sm tabular-nums">
								{servers}
								<span className="text-muted-foreground">
									{" "}
									of {admin?.user.serversQuantity} in your plan
								</span>
							</span>
						</div>
						<Progress value={safePercentage} className="h-1.5" />
						<div className="flex items-center gap-3">
							{admin && admin.user.serversQuantity! <= (servers ?? 0) && (
								<p className="text-xs text-yellow-600 dark:text-yellow-500">
									You've reached your server limit. Add more servers to your
									plan to create new ones.
								</p>
							)}
							<div className="ml-auto">
								<Dialog>
									<DialogTrigger asChild>
										<Button
											variant="ghost"
											size="sm"
											className="text-muted-foreground"
										>
											<Bell className="size-3.5" />
											Billing emails
										</Button>
									</DialogTrigger>
									<DialogContent className="sm:max-w-md">
										<DialogHeader>
											<DialogTitle>Notification Settings</DialogTitle>
											<DialogDescription>
												Configure your billing email notifications.
											</DialogDescription>
										</DialogHeader>
										<div className="flex items-center justify-between rounded-lg border p-4">
											<div className="space-y-0.5">
												<Label htmlFor="invoice-notifications">
													Invoice Notifications
												</Label>
												<p className="text-sm text-muted-foreground">
													Receive email notifications for payments and failed
													charges.
												</p>
											</div>
											<Switch
												id="invoice-notifications"
												checked={admin?.user.sendInvoiceNotifications ?? false}
												onCheckedChange={async (checked) => {
													await updateInvoiceNotifications({
														enabled: checked,
													})
														.then(() => {
															utils.user.get.invalidate();
															toast.success(
																checked
																	? "Invoice notifications enabled"
																	: "Invoice notifications disabled",
															);
														})
														.catch(() => {
															toast.error(
																"Failed to update invoice notifications",
															);
														});
												}}
											/>
										</div>
									</DialogContent>
								</Dialog>
							</div>
						</div>
					</div>
				)}
				{isEnterpriseCloud && (
					<div className="flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 max-w-2xl">
						<ShieldCheck className="h-6 w-6 text-primary shrink-0 mt-0.5" />
						<div className="flex flex-col gap-1">
							<h3 className="text-base font-semibold text-foreground">
								Enterprise Cloud Plan
							</h3>
							<p className="text-sm text-muted-foreground">
								Your organization is on a managed Enterprise plan. Billing is
								handled separately — contact your account manager for any
								changes.
							</p>
							{admin?.user.stripeCustomerId && (
								<Button
									variant="secondary"
									className="w-fit mt-2"
									onClick={async () => {
										const session = await createCustomerPortalSession();
										window.open(session.url);
									}}
								>
									<Settings />
									Manage Subscription
								</Button>
							)}
						</div>
					</div>
				)}
				{/* Upgrade: solo para usuarios en plan legacy con nuevos planes disponibles */}
				{!isEnterpriseCloud &&
					useNewPricing &&
					data?.currentPlan === "legacy" &&
					data?.subscriptions?.length > 0 && (
						<div className="rounded-xl border border-border bg-primary/5 p-4 space-y-4 max-w-2xl">
							<h3 className="text-lg font-medium">Upgrade your plan</h3>
							<p className="text-sm text-muted-foreground">
								You’re on the legacy plan. Switch to Hobby or Startup (same
								benefits). You can also choose annual billing (20% off). Stripe
								will prorate the change.
							</p>

							<span className="text-sm font-medium block">
								Billing interval
							</span>
							<div className="flex gap-2 flex-wrap">
								<Button
									variant={!updateFormAnnual ? "default" : "outline"}
									size="sm"
									className="min-w-24"
									onClick={() => setUpdateFormAnnual(false)}
								>
									Monthly
								</Button>
								<Button
									variant={updateFormAnnual ? "default" : "outline"}
									size="sm"
									className="min-w-24"
									onClick={() => setUpdateFormAnnual(true)}
								>
									Annual (20% off)
								</Button>
							</div>

							<span className="text-sm font-medium block">New plan</span>
							<div className="flex gap-2 flex-wrap">
								<Button
									variant={upgradeTier === "hobby" ? "default" : "outline"}
									size="sm"
									className="min-w-24"
									onClick={() => setUpgradeTier("hobby")}
								>
									Hobby
								</Button>
								<Button
									variant={upgradeTier === "startup" ? "default" : "outline"}
									size="sm"
									className="min-w-24"
									onClick={() => setUpgradeTier("startup")}
								>
									Startup
								</Button>
							</div>

							{upgradeTier && (
								<div className="flex flex-col gap-3 pt-1">
									<span className="text-sm font-medium">
										Servers
										{upgradeTier === "startup" &&
											` (min. ${STARTUP_SERVERS_INCLUDED})`}
									</span>
									<div className="flex items-center gap-2 w-fit">
										<Button
											aria-label="Fewer servers"
											variant="outline"
											size="icon"
											className="h-8 w-8"
											disabled={
												upgradeTier === "startup"
													? upgradeServerQty <= STARTUP_SERVERS_INCLUDED
													: upgradeServerQty <= 1
											}
											onClick={() =>
												setUpgradeServerQty((q) =>
													Math.max(
														upgradeTier === "startup"
															? STARTUP_SERVERS_INCLUDED
															: 1,
														q - 1,
													),
												)
											}
										>
											<MinusIcon className="h-4 w-4" />
										</Button>
										<NumberInput
											value={upgradeServerQty}
											onChange={(e) => {
												const v =
													Number((e.target as HTMLInputElement).value) || 0;
												setUpgradeServerQty(
													Math.max(
														upgradeTier === "startup"
															? STARTUP_SERVERS_INCLUDED
															: 1,
														v,
													),
												);
											}}
											className="w-20 h-8"
										/>
										<Button
											aria-label="More servers"
											variant="outline"
											size="icon"
											className="h-8 w-8"
											onClick={() => setUpgradeServerQty((q) => q + 1)}
										>
											<PlusIcon className="h-4 w-4" />
										</Button>
									</div>
									<p className="text-sm text-muted-foreground">
										{upgradeTier === "hobby"
											? `$${calculatePriceHobby(upgradeServerQty, updateFormAnnual).toFixed(2)} per ${updateFormAnnual ? "year" : "month"}`
											: `$${calculatePriceStartup(upgradeServerQty, updateFormAnnual).toFixed(2)} per ${updateFormAnnual ? "year" : "month"}`}
									</p>
									<DialogAction
										title="Confirm upgrade"
										description={
											<div className="space-y-2">
												<p className="font-medium text-foreground">
													Current plan: Legacy
												</p>
												<p className="font-medium text-foreground">
													New plan:{" "}
													{upgradeTier === "startup" ? "Startup" : "Hobby"} ·{" "}
													{upgradeServerQty} server
													{upgradeServerQty !== 1 ? "s" : ""} · $
													{upgradeTier === "hobby"
														? calculatePriceHobby(
																upgradeServerQty,
																updateFormAnnual,
															).toFixed(2)
														: calculatePriceStartup(
																upgradeServerQty,
																updateFormAnnual,
															).toFixed(2)}
													/{updateFormAnnual ? "yr" : "mo"} (
													{updateFormAnnual ? "annual" : "monthly"})
												</p>
												<p className="text-sm text-muted-foreground">
													Stripe will prorate the change.
												</p>
											</div>
										}
										type="default"
										onClick={async () => {
											if (!upgradeTier) return;
											try {
												await upgradeSubscription({
													tier: upgradeTier,
													serverQuantity: upgradeServerQty,
													isAnnual: updateFormAnnual,
												});
												await utils.stripe.getProducts.invalidate();
												await utils.user.get.invalidate();
												setUpgradeTier(null);
												toast.success("Plan upgraded successfully");
											} catch {
												toast.error("Error upgrading plan");
											}
										}}
									>
										<Button
											className="w-full sm:w-auto"
											disabled={
												isUpgrading ||
												(upgradeTier === "startup" &&
													upgradeServerQty < STARTUP_SERVERS_INCLUDED)
											}
										>
											{isUpgrading ? (
												<>
													<Loader2 className="mr-2 h-4 w-4 animate-spin" />
													Upgrading…
												</>
											) : (
												"Upgrade plan"
											)}
										</Button>
									</DialogAction>
								</div>
							)}
						</div>
					)}
				{/* Cambiar plan o cantidad de servidores (usuarios en Hobby o Startup; el portal no permite esto) */}
				{!isEnterpriseCloud &&
					useNewPricing &&
					(data?.currentPlan === "hobby" || data?.currentPlan === "startup") &&
					data?.subscriptions?.length > 0 && (
						<div className="flex max-w-2xl flex-col gap-4 rounded-lg border border-border p-4">
							<div className="flex flex-col gap-0.5">
								<span className="text-sm font-medium">Change plan</span>
								<span className="text-xs text-muted-foreground">
									You're on{" "}
									{data?.currentPlan === "startup" ? "Startup" : "Hobby"} ·{" "}
									{admin?.user.serversQuantity ?? 0} server
									{(admin?.user.serversQuantity ?? 0) !== 1 ? "s" : ""}
									{data?.currentPriceAmount != null &&
										` · $${data.currentPriceAmount.toFixed(2)}/${data?.isAnnualCurrent ? "yr" : "mo"}`}
									. Stripe prorates any change.
								</span>
							</div>
							<div className="divide-y divide-border rounded-md border border-border">
								<div className="flex items-center justify-between gap-4 px-3 py-2.5">
									<span className="text-sm">Plan</span>
									<Segmented
										options={[
											{ value: "hobby", label: "Hobby" },
											{ value: "startup", label: "Startup" },
										]}
										value={upgradeTier}
										onChange={(value) =>
											setUpgradeTier(value as "hobby" | "startup")
										}
									/>
								</div>
								<div className="flex items-center justify-between gap-4 px-3 py-2.5">
									<span className="text-sm">Billing</span>
									<Segmented
										options={[
											{ value: "monthly", label: "Monthly" },
											{ value: "annual", label: "Annual −20%" },
										]}
										value={updateFormAnnual ? "annual" : "monthly"}
										onChange={(value) =>
											setUpdateFormAnnual(value === "annual")
										}
									/>
								</div>
								{upgradeTier && (
									<div className="flex items-center justify-between gap-4 px-3 py-2.5">
										<span className="text-sm">
											Servers
											{upgradeTier === "startup" && (
												<span className="ml-1.5 text-xs text-muted-foreground">
													min. {STARTUP_SERVERS_INCLUDED}
												</span>
											)}
										</span>
										<div className="flex items-center gap-1">
											<Button
												variant="outline"
												size="icon"
												className="size-8"
												aria-label="Fewer servers"
												disabled={
													upgradeTier === "startup"
														? upgradeServerQty <= STARTUP_SERVERS_INCLUDED
														: upgradeServerQty <= 1
												}
												onClick={() =>
													setUpgradeServerQty((q) =>
														Math.max(
															upgradeTier === "startup"
																? STARTUP_SERVERS_INCLUDED
																: 1,
															q - 1,
														),
													)
												}
											>
												<MinusIcon className="size-3.5" />
											</Button>
											<NumberInput
												value={upgradeServerQty}
												onChange={(e) => {
													const v =
														Number((e.target as HTMLInputElement).value) || 0;
													setUpgradeServerQty(
														Math.max(
															upgradeTier === "startup"
																? STARTUP_SERVERS_INCLUDED
																: 1,
															v,
														),
													);
												}}
												className="h-8 w-16 text-center"
											/>
											<Button
												variant="outline"
												size="icon"
												className="size-8"
												aria-label="More servers"
												onClick={() => setUpgradeServerQty((q) => q + 1)}
											>
												<PlusIcon className="size-3.5" />
											</Button>
										</div>
									</div>
								)}
							</div>
							{upgradeTier && (
								<div className="flex items-center justify-between gap-3">
									<span className="text-sm">
										<span className="font-medium tabular-nums">
											$
											{(upgradeTier === "hobby"
												? calculatePriceHobby(
														upgradeServerQty,
														updateFormAnnual,
													)
												: calculatePriceStartup(
														upgradeServerQty,
														updateFormAnnual,
													)
											).toFixed(2)}
										</span>
										<span className="text-muted-foreground">
											/{updateFormAnnual ? "year" : "month"}
											{data?.currentPriceAmount != null &&
												` · now $${data.currentPriceAmount.toFixed(2)}/${data?.isAnnualCurrent ? "yr" : "mo"}`}
										</span>
									</span>
									<DialogAction
										title="Confirm plan change"
										description={
											<div className="space-y-2">
												<p className="font-medium text-foreground">
													Current plan:{" "}
													{data?.currentPlan === "startup"
														? "Startup"
														: "Hobby"}{" "}
													· {admin?.user.serversQuantity ?? 0} server
													{(admin?.user.serversQuantity ?? 0) !== 1 ? "s" : ""}{" "}
													·{" "}
													{data?.currentPriceAmount != null
														? `$${data.currentPriceAmount.toFixed(2)}/${data?.isAnnualCurrent ? "yr" : "mo"}`
														: ""}{" "}
													({data?.isAnnualCurrent ? "annual" : "monthly"})
												</p>
												<p className="font-medium text-foreground">
													New plan:{" "}
													{upgradeTier === "startup" ? "Startup" : "Hobby"} ·{" "}
													{upgradeServerQty} server
													{upgradeServerQty !== 1 ? "s" : ""} · $
													{upgradeTier === "hobby"
														? calculatePriceHobby(
																upgradeServerQty,
																updateFormAnnual,
															).toFixed(2)
														: calculatePriceStartup(
																upgradeServerQty,
																updateFormAnnual,
															).toFixed(2)}
													/{updateFormAnnual ? "yr" : "mo"} (
													{updateFormAnnual ? "annual" : "monthly"})
												</p>
												<p className="text-sm text-muted-foreground">
													Stripe will prorate the change.
												</p>
											</div>
										}
										type="default"
										onClick={async () => {
											if (!upgradeTier) return;
											try {
												await upgradeSubscription({
													tier: upgradeTier,
													serverQuantity: upgradeServerQty,
													isAnnual: updateFormAnnual,
												});
												await utils.stripe.getProducts.invalidate();

												// add delay of 3 seconds
												await new Promise((resolve) =>
													setTimeout(resolve, 3000),
												);
												await utils.user.get.invalidate();
												setUpgradeTier(null);
												toast.success("Subscription updated successfully");
											} catch {
												toast.error("Error updating subscription");
											}
										}}
									>
										<Button
											size="sm"
											disabled={
												isUpgrading ||
												(upgradeTier === "startup" &&
													upgradeServerQty < STARTUP_SERVERS_INCLUDED)
											}
										>
											{isUpgrading ? (
												<>
													<Loader2 className="mr-2 h-4 w-4 animate-spin" />
													Updating…
												</>
											) : (
												"Update subscription"
											)}
										</Button>
									</DialogAction>
								</div>
							)}
						</div>
					)}
				<p className="text-xs text-muted-foreground">
					Need help?{" "}
					<a
						href="https://discord.gg/2tBnJ3jDJc"
						target="_blank"
						rel="noopener noreferrer"
						className="text-foreground underline-offset-2 hover:underline"
					>
						Ask us on Discord
					</a>
					{" · "}Don't have a server?{" "}
					<Link
						to="/settings/$section"
						params={{ section: "cloud-servers" }}
						className="text-foreground underline-offset-2 hover:underline"
					>
						Get one in Cloud Servers →
					</Link>
				</p>
				{isPending ? (
					<span className="text-base text-muted-foreground flex flex-row gap-3 items-center justify-center min-h-[10vh]">
						Loading...
						<Loader2 className="animate-spin" />
					</span>
				) : useNewPricing ? (
					<>
						<Tabs
							defaultValue="monthly"
							value={isAnnual ? "annual" : "monthly"}
							className="w-full"
							onValueChange={(e) => setIsAnnual(e === "annual")}
						>
							<TabsList className="">
								<TabsTrigger value="monthly">Monthly</TabsTrigger>
								<TabsTrigger value="annual">Annual (20% off)</TabsTrigger>
							</TabsList>
						</Tabs>
						<div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
							{/* Hobby */}
							<section className="flex flex-col rounded-lg border border-border p-5">
								{isAnnual && (
									<Badge className="mb-3 w-fit" variant="secondary">
										20% off
									</Badge>
								)}
								<h3 className="text-base font-semibold text-foreground">
									Hobby
								</h3>
								<p className="mt-1 text-sm text-muted-foreground">
									Everything an individual developer needs
								</p>
								<div className="mt-4">
									<p className="text-xl font-semibold text-foreground">
										$
										{calculatePriceHobby(hobbyServerQuantity, isAnnual).toFixed(
											2,
										)}
										/{isAnnual ? "yr" : "mo"}
									</p>
									<p className="text-xs text-muted-foreground mt-0.5">
										Add more servers as you&apos;d like for{" "}
										{isAnnual ? "$43.20/yr" : "$4.50/mo"}
									</p>
									{isAnnual && (
										<p className="text-xs text-muted-foreground mt-2">
											$
											{(
												calculatePriceHobby(hobbyServerQuantity, true) / 12
											).toFixed(2)}
											/mo
										</p>
									)}
								</div>
								<ul className="mt-4 flex flex-col gap-1.5 text-[14px] text-muted-foreground">
									{[
										"Unlimited Deployments",
										"Unlimited Databases",
										"Unlimited Applications",
										"Setup 1 Server",
										"1 Organization",
										"1 User",
										"2 Environments",
										"1 Volume Backup per Application",
										"1 Backup per Database",
										"1 Scheduled Job per Application",
										"Community Support (Discord)",
									].map((f) => (
										<li key={f} className="flex items-start gap-2">
											<CheckIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" />
											<span>{f}</span>
										</li>
									))}
								</ul>
								<div className="mt-6 flex flex-col gap-3">
									{canSubscribe && (
										<div className="flex items-center gap-2">
											<span className="text-sm text-muted-foreground">
												Servers:
											</span>
											<Button
												aria-label="Fewer servers"
												disabled={hobbyServerQuantity <= 1}
												variant="outline"
												size="icon"
												onClick={() =>
													setHobbyServerQuantity((q) => Math.max(1, q - 1))
												}
											>
												<MinusIcon className="h-4 w-4" />
											</Button>
											<NumberInput
												value={hobbyServerQuantity}
												onChange={(e) =>
													setHobbyServerQuantity(
														Math.max(
															1,
															Number((e.target as HTMLInputElement).value) || 1,
														),
													)
												}
												className="text-center"
											/>
											<Button
												aria-label="More servers"
												variant="outline"
												size="icon"
												onClick={() => setHobbyServerQuantity((q) => q + 1)}
											>
												<PlusIcon className="h-4 w-4" />
											</Button>
										</div>
									)}
									<div className="flex flex-col gap-2 w-full">
										{canSubscribe && (
											<Button
												className="w-full"
												onClick={() =>
													handleCheckout("hobby", data!.hobbyProductId!)
												}
												disabled={hobbyServerQuantity < 1}
											>
												<CreditCard />
												Get Started
											</Button>
										)}
									</div>
								</div>
							</section>

							{/* Startup - Recommended */}
							<section className="flex flex-col rounded-lg border border-muted-foreground/30 p-5">
								<div className="mb-3 flex flex-wrap gap-2">
									<Badge className="w-fit" variant="default">
										Recommended
									</Badge>
									{isAnnual && (
										<Badge className="w-fit" variant="secondary">
											20% off
										</Badge>
									)}
								</div>
								<h3 className="text-base font-semibold text-foreground">
									Startup
								</h3>
								<p className="mt-1 text-sm text-muted-foreground">
									Perfect for small to mid-size teams
								</p>
								<div className="mt-4">
									<p className="text-xl font-semibold text-foreground">
										$
										{calculatePriceStartup(
											startupServerQuantity,
											isAnnual,
										).toFixed(2)}
										/{isAnnual ? "yr" : "mo"}
									</p>
									<p className="text-xs text-muted-foreground mt-0.5">
										Add more servers as you&apos;d like for{" "}
										{isAnnual ? "$43.20/yr" : "$4.50/mo"}
									</p>
									{isAnnual && (
										<p className="text-xs text-muted-foreground mt-2">
											$
											{(
												calculatePriceStartup(startupServerQuantity, true) / 12
											).toFixed(2)}
											/mo
										</p>
									)}
								</div>
								<ul className="mt-4 flex flex-col gap-1.5 text-[14px] text-muted-foreground">
									<li className="flex items-start gap-2 font-medium text-foreground">
										<CheckIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" />
										All the features of Hobby, plus…
									</li>
									{[
										"Setup up to 3 Servers",
										"3 Organizations",
										"Unlimited Users",
										"Unlimited Environments",
										"Unlimited Volume Backups",
										"Unlimited Database Backups",
										"Unlimited Scheduled Jobs",
										"Basic RBAC (Admin, Developer)",
										"2FA",
										"Email and Chat Support",
									].map((f) => (
										<li key={f} className="flex items-start gap-2">
											<CheckIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" />
											<span>{f}</span>
										</li>
									))}
								</ul>
								<div className="mt-6 flex flex-col gap-3">
									{canSubscribe && (
										<div className="flex flex-col gap-2">
											<span className="text-sm font-medium text-foreground">
												Servers (min. {STARTUP_SERVERS_INCLUDED} included)
											</span>
											<div className="flex items-center gap-2">
												<Button
													aria-label="Fewer servers"
													disabled={
														startupServerQuantity <= STARTUP_SERVERS_INCLUDED
													}
													variant="outline"
													size="icon"
													className="h-8 w-8"
													onClick={() =>
														setStartupServerQuantity((q) =>
															Math.max(STARTUP_SERVERS_INCLUDED, q - 1),
														)
													}
												>
													<MinusIcon className="h-4 w-4" />
												</Button>
												<NumberInput
													value={startupServerQuantity}
													onChange={(e) =>
														setStartupServerQuantity(
															Math.max(
																STARTUP_SERVERS_INCLUDED,
																Number((e.target as HTMLInputElement).value) ||
																	STARTUP_SERVERS_INCLUDED,
															),
														)
													}
													className="h-8 text-center"
												/>
												<Button
													aria-label="More servers"
													variant="outline"
													size="icon"
													className="h-8 w-8"
													onClick={() => setStartupServerQuantity((q) => q + 1)}
												>
													<PlusIcon className="h-4 w-4" />
												</Button>
											</div>
										</div>
									)}
									<div className="flex flex-col gap-2 w-full">
										{canSubscribe && (
											<Button
												className="w-full"
												onClick={() =>
													handleCheckout("startup", data!.startupProductId!)
												}
												disabled={
													startupServerQuantity < STARTUP_SERVERS_INCLUDED
												}
											>
												<CreditCard />
												Get Started
											</Button>
										)}
									</div>
								</div>
							</section>

							{/* Enterprise */}
							<section className="flex flex-col rounded-lg border border-border p-5">
								<h3 className="text-base font-semibold text-foreground">
									Enterprise
								</h3>
								<p className="mt-1 text-sm text-muted-foreground">
									For large organizations who want more control
								</p>
								<div className="mt-4">
									<p className="text-xl font-semibold text-foreground">
										Contact Sales
									</p>
								</div>
								<ul className="mt-4 flex flex-col gap-1.5 text-[14px] text-muted-foreground">
									<li className="flex items-start gap-2 font-medium text-foreground">
										<CheckIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" />
										All the features of Startup, plus…
									</li>
									{[
										"Up to Unlimited Servers",
										"Up to Unlimited Organizations",
										"Fine-grained RBAC",
										"Complete Hosting Flexibility",
										"SSO / SAML (Azure, OKTA, etc)",
										"Audit Logs",
										"MSA/SLA",
										"White Labeling",
										"Priority Support and Services",
									].map((f) => (
										<li key={f} className="flex items-start gap-2">
											<CheckIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" />
											<span>{f}</span>
										</li>
									))}
								</ul>
								<Button variant="outline" className="mt-6 w-full" asChild>
									<a
										href="https://dokploy.com/contact"
										target="_blank"
										rel="noopener noreferrer"
									>
										<Mail />
										Contact Sales
									</a>
								</Button>
							</section>
						</div>
					</>
				) : (
					<>
						<Tabs
							defaultValue="monthly"
							value={isAnnual ? "annual" : "monthly"}
							className="w-full"
							onValueChange={(e) => setIsAnnual(e === "annual")}
						>
							<TabsList className="grid w-full max-w-56 grid-cols-2">
								<TabsTrigger value="monthly">Monthly</TabsTrigger>
								<TabsTrigger value="annual">Annual (20% off)</TabsTrigger>
							</TabsList>
						</Tabs>
						{products?.map((product) => {
							const featured = true;
							return (
								<div key={product.id}>
									<section
										className={clsx(
											"flex flex-col rounded-3xl  border-dashed border-2 px-4 max-w-sm",
											featured
												? "order-first  border py-8 lg:order-0"
												: "lg:py-8",
										)}
									>
										{isAnnual && (
											<div className="mb-4 flex flex-row items-center gap-2">
												<Badge>Recommended 🚀</Badge>
											</div>
										)}
										{isAnnual ? (
											<div className="flex flex-row gap-2 items-center">
												<p className="text-2xl font-semibold tracking-tight text-primary ">
													${" "}
													{calculatePrice(
														hobbyServerQuantity,
														isAnnual,
													).toFixed(2)}{" "}
													USD
												</p>
												|
												<p className="text-base font-semibold tracking-tight text-muted-foreground">
													${" "}
													{(
														calculatePrice(hobbyServerQuantity, isAnnual) / 12
													).toFixed(2)}{" "}
													/ Month USD
												</p>
											</div>
										) : (
											<p className="text-2xl font-semibold tracking-tight text-primary ">
												${" "}
												{calculatePrice(hobbyServerQuantity, isAnnual).toFixed(
													2,
												)}{" "}
												USD
											</p>
										)}
										<h3 className="mt-5 font-medium text-lg text-primary">
											{product.name}
										</h3>
										<p
											className={clsx(
												"text-sm",
												featured ? "text-white" : "text-slate-400",
											)}
										>
											{product.description}
										</p>

										<ul
											className={clsx(
												" mt-4 flex flex-col gap-y-2 text-sm",
												featured ? "text-white" : "text-slate-200",
											)}
										>
											{[
												"All the features of Dokploy",
												"Unlimited deployments",
												"Self-hosted on your own infrastructure",
												"Full access to all deployment features",
												"Dokploy integration",
												"Backups",
												"All Incoming features",
											].map((feature) => (
												<li
													key={feature}
													className="flex text-muted-foreground"
												>
													<CheckIcon />
													<span className="ml-4">{feature}</span>
												</li>
											))}
										</ul>
										<div className="flex flex-col gap-2 mt-4">
											<div className="flex items-center gap-2 justify-center">
												<span className="text-sm text-muted-foreground">
													{hobbyServerQuantity} Servers
												</span>
											</div>

											<div className="flex items-center space-x-2">
												<Button
													aria-label="Fewer servers"
													disabled={hobbyServerQuantity <= 1}
													variant="outline"
													onClick={() => {
														if (hobbyServerQuantity <= 1) return;

														setHobbyServerQuantity(hobbyServerQuantity - 1);
													}}
												>
													<MinusIcon className="h-4 w-4" />
												</Button>
												<NumberInput
													value={hobbyServerQuantity}
													onChange={(e) => {
														setHobbyServerQuantity(
															e.target.value as unknown as number,
														);
													}}
												/>

												<Button
													aria-label="More servers"
													variant="outline"
													onClick={() => {
														setHobbyServerQuantity(hobbyServerQuantity + 1);
													}}
												>
													<PlusIcon className="h-4 w-4" />
												</Button>
											</div>
											<div className="flex flex-col gap-2 mt-4 w-full">
												{canSubscribe && (
													<Button
														className="w-full"
														onClick={async () => {
															handleCheckout("legacy", product.id);
														}}
														disabled={hobbyServerQuantity < 1}
													>
														<CreditCard />
														Subscribe
													</Button>
												)}
											</div>
										</div>
									</section>
								</div>
							);
						})}
					</>
				)}
			</div>
		</div>
	);
};

const Segmented = ({
	options,
	value,
	onChange,
}: {
	options: { value: string; label: string }[];
	value: string | null;
	onChange: (value: string) => void;
}) => (
	<div className="flex h-8 items-center gap-0.5 rounded-lg border border-border p-0.5">
		{options.map((option) => (
			<button
				key={option.value}
				type="button"
				onClick={() => onChange(option.value)}
				className={
					value === option.value
						? "h-full rounded-md bg-foreground/10 px-3 text-xs font-medium text-foreground"
						: "h-full rounded-md px-3 text-xs text-muted-foreground hover:text-foreground"
				}
			>
				{option.label}
			</button>
		))}
	</div>
);
