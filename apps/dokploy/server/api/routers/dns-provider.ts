import {
	countLinkedDomains,
	countLinkedDomainsByProvider,
	createDnsProvider,
	createDnsProviderRecord,
	deleteDnsProviderRecord,
	findDnsProviderInOrganization,
	findDnsProvidersByOrganizationId,
	invalidateDnsZoneCache,
	listDnsProviderRecords,
	listDnsProviderZones,
	maskDnsProviderConfig,
	mergeDnsProviderConfig,
	removeDnsProvider,
	testDnsProviderConnection,
	updateDnsProvider,
	updateDnsProviderRecord,
} from "@dokploy/server";
import { TRPCError } from "@trpc/server";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateDnsProvider,
	apiCreateDnsRecord,
	apiDeleteDnsRecord,
	apiFindOneDnsProvider,
	apiListDnsRecords,
	apiListDnsZones,
	apiRemoveDnsProvider,
	apiTestDnsProvider,
	apiUpdateDnsProvider,
	apiUpdateDnsRecord,
} from "@/server/db/schema";
import {
	createTRPCRouter,
	requireSensitiveVerification,
	withPermission,
} from "../trpc";

export const dnsProviderRouter = createTRPCRouter({
	create: withPermission("dnsProvider", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateDnsProvider)
		.mutation(async ({ ctx, input }) => {
			const provider = await createDnsProvider(
				input,
				ctx.session.activeOrganizationId,
			);
			await audit(ctx, {
				action: "create",
				resourceType: "dnsProvider",
				resourceId: provider.dnsProviderId,
				resourceName: provider.name,
			});
			return { ...provider, config: maskDnsProviderConfig(provider.config) };
		}),

	update: withPermission("dnsProvider", "update")
		.use(requireSensitiveVerification)
		.input(apiUpdateDnsProvider)
		.mutation(async ({ ctx, input }) => {
			const current = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			if (current.providerType !== input.config.providerType) {
				const linked = await countLinkedDomains(input.dnsProviderId);
				if (linked > 0) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: `${linked} domain(s) manage DNS records with this provider. Stop managing them before changing the provider type.`,
					});
				}
			}
			const updated = await updateDnsProvider(
				input.dnsProviderId,
				input.name,
				input.config,
			);
			invalidateDnsZoneCache(updated.dnsProviderId);
			await audit(ctx, {
				action: "update",
				resourceType: "dnsProvider",
				resourceId: updated.dnsProviderId,
				resourceName: updated.name,
			});
			return { ...updated, config: maskDnsProviderConfig(updated.config) };
		}),

	remove: withPermission("dnsProvider", "delete")
		.use(requireSensitiveVerification)
		.input(apiRemoveDnsProvider)
		.mutation(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			await audit(ctx, {
				action: "delete",
				resourceType: "dnsProvider",
				resourceId: provider.dnsProviderId,
				resourceName: provider.name,
			});
			await removeDnsProvider(input.dnsProviderId);
			invalidateDnsZoneCache(input.dnsProviderId);
			return true;
		}),

	all: withPermission("dnsProvider", "read").query(async ({ ctx }) => {
		const providers = await findDnsProvidersByOrganizationId(
			ctx.session.activeOrganizationId,
		);
		const linked = await countLinkedDomainsByProvider(
			providers.map((provider) => provider.dnsProviderId),
		);
		return providers.map((provider) => ({
			...provider,
			config: maskDnsProviderConfig(provider.config),
			linkedDomains: linked.get(provider.dnsProviderId) ?? 0,
		}));
	}),

	one: withPermission("dnsProvider", "read")
		.input(apiFindOneDnsProvider)
		.query(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			return { ...provider, config: maskDnsProviderConfig(provider.config) };
		}),

	testConnection: withPermission("dnsProvider", "create")
		.input(apiTestDnsProvider)
		.mutation(async ({ ctx, input }) => {
			if (!input.config && !input.dnsProviderId) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Provide a config or a dnsProviderId to test",
				});
			}

			let config = input.config;
			if (input.dnsProviderId) {
				const provider = await findDnsProviderInOrganization(
					input.dnsProviderId,
					ctx.session.activeOrganizationId,
				);
				config = config
					? mergeDnsProviderConfig(config, provider.config)
					: provider.config;
			}

			await testDnsProviderConnection(config!);
			return true;
		}),

	listZones: withPermission("dnsProvider", "read")
		.input(apiListDnsZones)
		.query(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			return await listDnsProviderZones(provider.config);
		}),

	listRecords: withPermission("dnsProvider", "read")
		.input(apiListDnsRecords)
		.query(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			return await listDnsProviderRecords(provider.config, input.zoneId);
		}),

	createRecord: withPermission("dnsProvider", "update")
		.use(requireSensitiveVerification)
		.input(apiCreateDnsRecord)
		.mutation(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			const record = await createDnsProviderRecord(provider.config, {
				zoneId: input.zoneId,
				type: input.type,
				name: input.name,
				content: input.content,
				ttl: input.ttl,
				proxied: input.proxied,
			});
			await audit(ctx, {
				action: "create",
				resourceType: "dnsProvider",
				resourceId: record.id,
				resourceName: input.name,
			});
			return record;
		}),

	updateRecord: withPermission("dnsProvider", "update")
		.use(requireSensitiveVerification)
		.input(apiUpdateDnsRecord)
		.mutation(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			const record = await updateDnsProviderRecord(
				provider.config,
				input.zoneId,
				input.recordId,
				{
					type: input.type,
					name: input.name,
					content: input.content,
					ttl: input.ttl,
					proxied: input.proxied,
				},
			);
			await audit(ctx, {
				action: "update",
				resourceType: "dnsProvider",
				resourceId: record.id,
				resourceName: input.name,
			});
			return record;
		}),

	deleteRecord: withPermission("dnsProvider", "delete")
		.use(requireSensitiveVerification)
		.input(apiDeleteDnsRecord)
		.mutation(async ({ ctx, input }) => {
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			await deleteDnsProviderRecord(
				provider.config,
				input.zoneId,
				input.recordId,
			);
			await audit(ctx, {
				action: "delete",
				resourceType: "dnsProvider",
				resourceId: input.recordId,
				resourceName: input.zoneId,
			});
			return true;
		}),
});
