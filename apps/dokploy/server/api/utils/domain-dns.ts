import {
	type DomainDnsSyncResult,
	findDnsProviderInOrganization,
	getWebServerSettings,
	isDnsAutomatableHost,
	reapplyPanelWhenResolvable,
	reapplyRouterWhenResolvable,
	syncDomainDns,
	syncPanelDns,
} from "@dokploy/server";
import { hasPermission } from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { audit } from "./audit";

type Ctx = Parameters<typeof audit>[0];

const SYNC_TIMEOUT_MS = 20_000;

export const assertCanManageDns = async (ctx: Ctx) => {
	if (
		!(await hasPermission(ctx as never, { dnsProvider: ["read", "update"] }))
	) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message:
				"Managing DNS records requires the read and update DNS provider permissions",
		});
	}
};

export const assertDnsLinkAllowed = async (
	ctx: Ctx,
	domain: {
		host: string;
		dnsProviderId: string;
		domainType?: string | null;
		previewDeploymentId?: string | null;
	},
) => {
	await assertCanManageDns(ctx);
	await findDnsProviderInOrganization(
		domain.dnsProviderId,
		ctx.session.activeOrganizationId,
	);
	if (domain.domainType === "preview" || domain.previewDeploymentId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Preview deployment domains can't manage DNS records",
		});
	}
	if (!isDnsAutomatableHost(domain.host)) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `DNS records can't be managed for ${domain.host}`,
		});
	}
};

// Waits up to 20s so the form can show the outcome; a slower provider finishes in the background.
const waitForSync = async (
	sync: Promise<DomainDnsSyncResult | null>,
): Promise<DomainDnsSyncResult> => {
	const timeout = new Promise<null>((resolve) =>
		setTimeout(() => resolve(null), SYNC_TIMEOUT_MS),
	);
	const result = await Promise.race([
		sync.catch(
			(error): DomainDnsSyncResult => ({
				status: "error",
				error:
					error instanceof Error
						? error.message
						: "Error syncing the DNS record",
				warnings: [],
				changed: false,
			}),
		),
		timeout,
	]);
	return (
		result ?? { status: "pending", error: null, warnings: [], changed: false }
	);
};

export const runDomainDnsSync = (
	ctx: Ctx,
	domain: { domainId: string; host: string },
	options: { replace?: boolean } = {},
) =>
	waitForSync(
		syncDomainDns(domain.domainId, options).then(async (result) => {
			if (result?.changed) {
				await audit(ctx, {
					action: "update",
					resourceType: "domain",
					resourceId: domain.domainId,
					resourceName: domain.host,
				});
			}
			if (result?.newlyRouted) {
				void reapplyRouterWhenResolvable(domain.domainId).catch(
					() => undefined,
				);
			}
			return result;
		}),
	);

// The panel is shared by every organization, but its record lives in one organization's zone.
export const isProviderInActiveOrganization = (
	ctx: Ctx,
	dnsProviderId: string,
) =>
	findDnsProviderInOrganization(
		dnsProviderId,
		ctx.session.activeOrganizationId,
	).then(
		() => true,
		() => false,
	);

export const runPanelDnsSync = async (
	ctx: Ctx,
	options: { replace?: boolean } = {},
) => {
	const { dnsProviderId } = (await getWebServerSettings()) ?? {};
	if (
		dnsProviderId &&
		!(await isProviderInActiveOrganization(ctx, dnsProviderId))
	) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "The panel's DNS record is managed by another organization",
		});
	}
	return waitForSync(
		syncPanelDns(options).then(async (result) => {
			if (result?.changed) {
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "panel-dns-record",
				});
			}
			if (result?.newlyRouted) {
				void reapplyPanelWhenResolvable().catch(() => undefined);
			}
			return result;
		}),
	);
};
