import {
	findUserById,
	hasCloudServers,
	hasServers,
	IS_CLOUD,
} from "@dokploy/server";
import { getOrganizationOwnerId } from "@dokploy/server/services/proprietary/sso";
import Stripe from "stripe";
import {
	HOBBY_PRICE_ANNUAL_ID,
	HOBBY_PRICE_MONTHLY_ID,
	LEGACY_PRICE_IDS,
	STARTUP_BASE_PRICE_ANNUAL_ID,
	STARTUP_BASE_PRICE_MONTHLY_ID,
} from "@/server/utils/stripe";

export type BillingPlan = "legacy" | "hobby" | "startup";

export const getStripeClient = () =>
	new Stripe(process.env.STRIPE_SECRET_KEY!, {
		apiVersion: "2024-09-30.acacia",
	});

export const CLOUD_SERVER_METADATA_TYPE = "cloud_server";

export const isCloudServerSubscription = (subscription: Stripe.Subscription) =>
	subscription.metadata?.type === CLOUD_SERVER_METADATA_TYPE;

export const planFromPriceIds = (priceIds: string[]): BillingPlan | null => {
	if (
		priceIds.some(
			(id) =>
				id === STARTUP_BASE_PRICE_MONTHLY_ID ||
				id === STARTUP_BASE_PRICE_ANNUAL_ID,
		)
	) {
		return "startup";
	}
	if (
		priceIds.some(
			(id) => id === HOBBY_PRICE_MONTHLY_ID || id === HOBBY_PRICE_ANNUAL_ID,
		)
	) {
		return "hobby";
	}
	if (priceIds.some((id) => LEGACY_PRICE_IDS.includes(id))) {
		return "legacy";
	}
	return null;
};

export const getCurrentPlanForUser = async (
	userId: string,
): Promise<BillingPlan | null> => {
	if (!IS_CLOUD) return null;

	const owner = await findUserById(userId);
	if (!owner?.stripeCustomerId) return null;

	const stripe = getStripeClient();
	// Every cloud server is one more subscription, so the plan can be far beyond the first page.
	const subscriptions = await stripe.subscriptions
		.list({
			customer: owner.stripeCustomerId,
			status: "all",
			limit: 100,
			expand: ["data.items.data.price"],
		})
		.autoPagingToArray({ limit: 1000 });

	const relevantSubs = subscriptions.filter(
		(sub) => !isCloudServerSubscription(sub) && sub.status === "active",
	);
	if (relevantSubs.length === 0) return null;

	const priceIds = relevantSubs.flatMap((sub) =>
		sub.items.data.map((item) => (item.price as Stripe.Price).id),
	);

	return planFromPriceIds(priceIds);
};

export const getCurrentPlan = async (
	organizationId: string,
): Promise<BillingPlan | null> => {
	if (!IS_CLOUD) return null;

	const ownerId = await getOrganizationOwnerId(organizationId);
	if (!ownerId) return null;

	return getCurrentPlanForUser(ownerId);
};

// Checkout reuses the owner's customer, so any of these would keep billing
// alongside the new subscription.
export const LIVE_SUBSCRIPTION_STATUSES: Stripe.Subscription.Status[] = [
	"active",
	"past_due",
];

export interface BillingStatus {
	plan: BillingPlan | null;
	hasActiveAccess: boolean;
	hasPaymentIssue: boolean;
	hasPaymentMethod: boolean;
	isAnnual: boolean;
	isEnterpriseCloud: boolean;
	hasStripeCustomer: boolean;
}

export const hasPlanAccess = async (
	ownerId: string,
	organizationId: string,
) => {
	if (!IS_CLOUD) return true;
	const owner = await findUserById(ownerId);
	if (owner.stripeSubscriptionId || owner.isEnterpriseCloud) return true;
	if (await hasServers(organizationId)) return true;
	return hasCloudServers(organizationId);
};

// An owner who skipped the plan step and never subscribed may look around; a lapsed subscription stays fully gated.
export const canBrowseWithoutPlan = async (ownerId: string) => {
	if (!IS_CLOUD) return false;
	const owner = await findUserById(ownerId);
	return !owner.stripeCustomerId && !!owner.onboardingCompletedAt;
};

export const getBillingStatus = async (
	userId: string,
): Promise<BillingStatus> => {
	if (!IS_CLOUD) {
		return {
			plan: null,
			hasActiveAccess: true,
			hasPaymentIssue: false,
			hasPaymentMethod: true,
			isAnnual: false,
			isEnterpriseCloud: false,
			hasStripeCustomer: false,
		};
	}

	const owner = await findUserById(userId);
	if (!owner?.stripeCustomerId) {
		return {
			plan: null,
			hasActiveAccess: false,
			hasPaymentIssue: false,
			hasPaymentMethod: false,
			isAnnual: false,
			isEnterpriseCloud: owner?.isEnterpriseCloud ?? false,
			hasStripeCustomer: false,
		};
	}

	const stripe = getStripeClient();
	const allSubscriptions = await stripe.subscriptions
		.list({
			customer: owner.stripeCustomerId,
			status: "all",
			limit: 100,
			expand: ["data.items.data.price", "data.customer"],
		})
		.autoPagingToArray({ limit: 1000 });
	const subscriptions = {
		data: allSubscriptions.filter((sub) => !isCloudServerSubscription(sub)),
	};

	const relevantSubs = subscriptions.data.filter(
		(sub) => sub.status === "active",
	);
	const priceIds = relevantSubs.flatMap((sub) =>
		sub.items.data.map((item) => (item.price as Stripe.Price).id),
	);
	const plan = planFromPriceIds(priceIds);

	const currentSub = relevantSubs[0];
	const customer = currentSub?.customer as Stripe.Customer | undefined;
	const hasPaymentMethod =
		!!currentSub?.default_payment_method ||
		!!customer?.invoice_settings?.default_payment_method;
	const isAnnual =
		(currentSub?.items.data[0]?.price as Stripe.Price | undefined)?.recurring
			?.interval === "year";

	return {
		plan,
		hasPaymentMethod,
		hasActiveAccess: plan !== null,
		hasPaymentIssue:
			plan === null &&
			subscriptions.data.some((sub) => sub.status === "past_due"),
		isAnnual,
		isEnterpriseCloud: owner.isEnterpriseCloud,
		hasStripeCustomer: true,
	};
};

const isMissingResource = (error: unknown) =>
	error instanceof Stripe.errors.StripeError &&
	error.code === "resource_missing";

export const cancelStripeSubscriptions = async (
	stripeCustomerId: string,
	stripe: Stripe = getStripeClient(),
) => {
	const subscriptions = await stripe.subscriptions
		.list({ customer: stripeCustomerId, status: "all", limit: 100 })
		.catch((error: unknown) => {
			if (isMissingResource(error)) return null;
			throw error;
		});

	const cancelledSubscriptions: string[] = [];
	for (const subscription of subscriptions?.data ?? []) {
		if (
			subscription.status === "canceled" ||
			subscription.status === "incomplete_expired"
		) {
			continue;
		}
		await stripe.subscriptions.cancel(subscription.id, {
			invoice_now: false,
			prorate: false,
		});
		cancelledSubscriptions.push(subscription.id);
	}

	return { cancelledSubscriptions };
};
