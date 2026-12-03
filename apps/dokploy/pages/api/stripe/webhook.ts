import { buffer } from "node:stream/consumers";
import {
	captureEvent,
	findUserById,
	isNotCloudServer,
	type Server,
	stableEventUuid,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { and, asc, eq } from "drizzle-orm";
import type { NextApiRequest, NextApiResponse } from "next";
import Stripe from "stripe";
import { organization, server, user } from "@/server/db/schema";
import { handleCloudServerEvent } from "@/server/utils/cloud-server-billing";
import {
	sendInvoiceEmail,
	sendPaymentFailedEmail,
} from "@/server/utils/stripe-notifications";

const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET!;

const STARTUP_BASE_PRICE_IDS = [
	process.env.STARTUP_BASE_PRICE_MONTHLY_ID,
	process.env.STARTUP_BASE_PRICE_ANNUAL_ID,
].filter(Boolean) as string[];

const STARTUP_SERVERS_INCLUDED = 3;

function getSubscriptionServersQuantity(
	items: Stripe.SubscriptionItem[],
): number {
	return items.reduce((sum, item) => {
		const priceId = (item.price as Stripe.Price).id;
		if (STARTUP_BASE_PRICE_IDS.includes(priceId)) {
			return sum + STARTUP_SERVERS_INCLUDED;
		}
		return sum + (item.quantity ?? 0);
	}, 0);
}

export const config = {
	api: {
		bodyParser: false,
	},
};

export default async function handler(
	req: NextApiRequest,
	res: NextApiResponse,
) {
	if (!endpointSecret) {
		return res.status(400).send("Webhook Error: Missing Stripe Secret Key");
	}
	const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
		apiVersion: "2024-09-30.acacia",
		maxNetworkRetries: 3,
	});

	const buf = await buffer(req);
	const sig = req.headers["stripe-signature"] as string;

	let event: Stripe.Event;

	try {
		event = stripe.webhooks.constructEvent(buf, sig, endpointSecret);
	} catch (err) {
		console.error(
			"Webhook signature verification failed.",
			err instanceof Error ? err.message : err,
		);
		return res.status(400).send("Webhook Error: ");
	}

	const webhooksAllowed = [
		"customer.subscription.created",
		"customer.subscription.deleted",
		"customer.subscription.updated",
		"invoice.created",
		"invoice.payment_succeeded",
		"invoice.payment_failed",
		"customer.deleted",
		"checkout.session.completed",
		"customer.subscription.trial_will_end",
	];

	if (!webhooksAllowed.includes(event.type)) {
		return res.status(400).send("Webhook Error: Invalid Event Type");
	}

	if (await handleCloudServerEvent(stripe, event)) {
		return res.status(200).json({ received: true });
	}

	const analyticsEventId = {
		uuid: stableEventUuid(event.id),
		timestamp: new Date(event.created * 1000),
	};

	switch (event.type) {
		case "checkout.session.completed": {
			const session = event.data.object as Stripe.Checkout.Session;
			const adminId = session?.metadata?.adminId as string;

			const subscription = await stripe.subscriptions.retrieve(
				session.subscription as string,
			);
			if (hasEnded(subscription)) {
				break;
			}
			const serversQuantity = getSubscriptionServersQuantity(
				subscription?.items?.data ?? [],
			);
			await db
				.update(user)
				.set({
					stripeCustomerId: session.customer as string,
					stripeSubscriptionId: session.subscription as string,
					serversQuantity,
				})
				.where(and(eq(user.id, adminId), eq(user.isEnterpriseCloud, false)))
				.returning();

			const admin = await findUserById(adminId);
			if (!admin) {
				return res.status(400).send("Webhook Error: Admin not found");
			}
			if (admin.isEnterpriseCloud) {
				break;
			}
			await captureEvent({
				distinctId: admin.id,
				...analyticsEventId,
				event: "subscription_activated",
				properties: {
					source: "checkout",
					servers_quantity: serversQuantity,
					$set: { billing_status: "active" },
				},
			});
			const newServersQuantity = admin.serversQuantity;
			await updateServersBasedOnQuantity(admin.id, newServersQuantity);
			break;
		}
		case "customer.subscription.created": {
			const newSubscription = event.data.object as Stripe.Subscription;

			const subscription = await stripe.subscriptions.retrieve(
				newSubscription.id,
			);
			// A late event of an older subscription must not replace the current one.
			if (
				subscription.status !== "active" &&
				subscription.status !== "trialing"
			) {
				break;
			}

			await db
				.update(user)
				.set({
					stripeSubscriptionId: newSubscription.id,
					stripeCustomerId: newSubscription.customer as string,
				})
				.where(
					and(
						eq(user.stripeCustomerId, newSubscription.customer as string),
						eq(user.isEnterpriseCloud, false),
					),
				)
				.returning();

			break;
		}

		case "customer.subscription.deleted": {
			const newSubscription = event.data.object as Stripe.Subscription;

			const admin = await findUserByStripeCustomerId(
				newSubscription.customer as string,
			);

			// The account may already be gone when the deletion flow cancelled
			// the subscription; nothing left to disable.
			if (!admin || admin.isEnterpriseCloud) {
				break;
			}

			if (isReplacedSubscription(admin, newSubscription.id)) {
				break;
			}

			await db
				.update(user)
				.set({
					stripeSubscriptionId: null,
					serversQuantity: 0,
				})
				.where(eq(user.id, admin.id));

			// Paying through checkout cancels the leftover trial subscription;
			// that is a conversion, not a lost trial.
			const otherActive = await stripe.subscriptions
				.list({
					customer: newSubscription.customer as string,
					status: "active",
					limit: 1,
				})
				.catch(() => null);
			if (otherActive?.data.length === 0) {
				const endedDuringTrial =
					!!newSubscription.trial_end &&
					(newSubscription.ended_at ?? event.created) <=
						newSubscription.trial_end;
				await captureEvent({
					distinctId: admin.id,
					...analyticsEventId,
					event: endedDuringTrial ? "trial_ended" : "subscription_canceled",
					properties: {
						cancellation_reason:
							newSubscription.cancellation_details?.reason ?? null,
						cancellation_feedback:
							newSubscription.cancellation_details?.feedback ?? null,
						$set: { billing_status: "canceled" },
					},
				});
			}

			await disableServers(admin.id);
			break;
		}
		case "customer.subscription.updated": {
			const eventSubscription = event.data.object as Stripe.Subscription;
			// Events can arrive out of order, so read the current state for access.
			const currentSubscription = await stripe.subscriptions.retrieve(
				eventSubscription.id,
			);

			const admin = await findUserByStripeCustomerId(
				currentSubscription.customer as string,
			);

			if (!admin) {
				return res.status(400).send("Webhook Error: Admin not found");
			}

			if (
				admin.isEnterpriseCloud ||
				isReplacedSubscription(admin, currentSubscription.id)
			) {
				break;
			}

			const previousStatus = (
				event.data.previous_attributes as Partial<Stripe.Subscription>
			)?.status;
			if (
				previousStatus === "trialing" &&
				eventSubscription.status === "active"
			) {
				await captureEvent({
					distinctId: admin.id,
					...analyticsEventId,
					event: "subscription_activated",
					properties: {
						source: "trial_converted",
						// A historical conversion should not overwrite a later billing state.
						...(currentSubscription.status === "active"
							? { $set: { billing_status: "active" } }
							: {}),
					},
				});
			}

			if (
				currentSubscription.status === "active" ||
				currentSubscription.status === "trialing"
			) {
				const serversQuantity = getSubscriptionServersQuantity(
					currentSubscription?.items?.data ?? [],
				);
				await db
					.update(user)
					.set({ serversQuantity, stripeSubscriptionId: currentSubscription.id })
					.where(eq(user.id, admin.id));

				await updateServersBasedOnQuantity(admin.id, serversQuantity);
			} else {
				await disableServers(admin.id);
				await db
					.update(user)
					.set({ serversQuantity: 0 })
					.where(eq(user.id, admin.id));
			}

			break;
		}
		case "invoice.payment_succeeded": {
			const newInvoice = event.data.object as Stripe.Invoice;

			const subscriptionId = getInvoiceSubscriptionId(newInvoice);
			if (!subscriptionId) {
				break;
			}

			const subscription = await stripe.subscriptions.retrieve(subscriptionId);

			if (subscription.status !== "active") {
				console.log(
					`Skipping invoice.payment_succeeded for subscription ${subscription.id} with status ${subscription.status}`,
				);
				break;
			}

			const admin = await findUserByStripeCustomerId(
				subscription.customer as string,
			);

			if (!admin) {
				return res.status(400).send("Webhook Error: Admin not found");
			}

			if (
				admin.isEnterpriseCloud ||
				isReplacedSubscription(admin, subscription.id)
			) {
				break;
			}

			const serversQuantity = getSubscriptionServersQuantity(
				subscription?.items?.data ?? [],
			);
			// Restores an id cleared by an old subscription's deletion.
			await db
				.update(user)
				.set({ serversQuantity, stripeSubscriptionId: subscription.id })
				.where(eq(user.id, admin.id));

			await updateServersBasedOnQuantity(admin.id, serversQuantity);

			if (admin.sendInvoiceNotifications) {
				await sendInvoiceEmail(newInvoice, admin);
			}

			break;
		}
		case "invoice.payment_failed": {
			const newInvoice = event.data.object as Stripe.Invoice;

			const subscriptionId = getInvoiceSubscriptionId(newInvoice);
			if (!subscriptionId) {
				break;
			}

			const subscription = await stripe.subscriptions.retrieve(subscriptionId);
			if (subscription.status !== "active") {
				const admin = await findUserByStripeCustomerId(
					newInvoice.customer as string,
				);

				if (!admin) {
					return res.status(400).send("Webhook Error: Admin not found");
				}

				if (
					admin.isEnterpriseCloud ||
					isReplacedSubscription(admin, subscription.id)
				) {
					break;
				}

				if (admin.sendInvoiceNotifications) {
					await sendPaymentFailedEmail(newInvoice, admin);
				}

				await db
					.update(user)
					.set({
						serversQuantity: 0,
					})
					.where(eq(user.id, admin.id));

				await disableServers(admin.id);
			}

			break;
		}

		case "customer.deleted": {
			const customer = event.data.object as Stripe.Customer;

			const admin = await findUserByStripeCustomerId(customer.id);
			if (!admin || admin.isEnterpriseCloud) {
				break;
			}

			await disableServers(admin.id);
			await db
				.update(user)
				.set({
					stripeCustomerId: null,
					stripeSubscriptionId: null,
					serversQuantity: 0,
				})
				.where(
					and(
						eq(user.stripeCustomerId, customer.id),
						eq(user.isEnterpriseCloud, false),
					),
				);

			break;
		}
		default:
			console.log(`Unhandled event type: ${event.type}`);
	}

	return res.status(200).json({ received: true });
}

const disableServers = async (userId: string) => {
	const organizations = await db.query.organization.findMany({
		where: eq(organization.ownerId, userId),
	});

	for (const org of organizations) {
		await db
			.update(server)
			.set({
				serverStatus: "inactive",
			})
			.where(and(eq(server.organizationId, org.id), isNotCloudServer()));
	}
};

const findUserByStripeCustomerId = async (stripeCustomerId: string) => {
	const userResult = await db.query.user.findFirst({
		where: eq(user.stripeCustomerId, stripeCustomerId),
	});
	return userResult;
};

// Late events of an ended subscription must not make it current again.
const hasEnded = (subscription: Stripe.Subscription) =>
	subscription.status === "canceled" ||
	subscription.status === "incomplete_expired" ||
	subscription.status === "unpaid";

// A customer can hold several subscriptions; only the one stored on the
// owner may change their plan and servers.
const isReplacedSubscription = (
	admin: { stripeSubscriptionId: string | null },
	subscriptionId: string,
) =>
	!!admin.stripeSubscriptionId && admin.stripeSubscriptionId !== subscriptionId;

const getInvoiceSubscriptionId = (invoice: Stripe.Invoice): string | null => {
	const subscription = invoice.subscription;
	if (typeof subscription === "string") return subscription;
	return subscription?.id ?? null;
};

const activateServer = async (serverId: string) => {
	await db
		.update(server)
		.set({ serverStatus: "active" })
		.where(eq(server.serverId, serverId));
};

const deactivateServer = async (serverId: string) => {
	await db
		.update(server)
		.set({ serverStatus: "inactive" })
		.where(eq(server.serverId, serverId));
};

export const findServersByUserIdSorted = async (userId: string) => {
	const organizations = await db.query.organization.findMany({
		where: eq(organization.ownerId, userId),
	});

	const servers: Server[] = [];
	for (const org of organizations) {
		const serversByOrg = await db.query.server.findMany({
			where: and(eq(server.organizationId, org.id), isNotCloudServer()),
			orderBy: asc(server.createdAt),
		});
		servers.push(...serversByOrg);
	}

	return servers;
};
export const updateServersBasedOnQuantity = async (
	userId: string,
	newServersQuantity: number,
) => {
	const servers = await findServersByUserIdSorted(userId);

	if (servers.length > newServersQuantity) {
		for (const [index, server] of servers.entries()) {
			if (index < newServersQuantity) {
				await activateServer(server.serverId);
			} else {
				await deactivateServer(server.serverId);
			}
		}
	} else {
		for (const server of servers) {
			await activateServer(server.serverId);
		}
	}
};
