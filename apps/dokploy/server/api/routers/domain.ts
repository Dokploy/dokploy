import {
	createDomain,
	type DomainDnsSyncResult,
	findApplicationById,
	findComposeById,
	findDnsProviderInOrganization,
	findDnsProvidersByOrganizationId,
	findDomainById,
	findDomainCertificateConflicts,
	findDomainsByApplicationId,
	findDomainsByComposeId,
	findPreviewDeploymentById,
	findServerById,
	findServerInOrganization,
	findZoneForHost,
	generateTraefikMeDomain,
	getProviderZones,
	getServerIpCandidates,
	getWebServerSettings,
	IS_CLOUD,
	isDnsAutomatableHost,
	manageDomain,
	normalizeDnsName,
	pendingDnsState,
	previewDomainDns,
	releaseDomainDns,
	removeDomain,
	removeDomainById,
	updateDomainById,
	validateDomain,
} from "@dokploy/server";
import {
	assertDomainAllowed,
	checkServicePermissionAndAccess,
	getDomainRestriction,
	hasPermission,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	assertCanManageDns,
	assertDnsLinkAllowed,
	runDomainDnsSync,
} from "@/server/api/utils/domain-dns";
import {
	apiCreateDomain,
	apiFindCompose,
	apiFindDomain,
	apiFindOneApplication,
	apiUpdateDomain,
} from "@/server/db/schema";

const findLinkedDomainForDns = async (
	ctx: Parameters<typeof assertCanManageDns>[0],
	domainId: string,
) => {
	const domain = await findDomainById(domainId);
	const serviceId = domain.applicationId || domain.composeId;
	if (!serviceId || !domain.dnsProviderId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "This domain doesn't manage a DNS record",
		});
	}
	await checkServicePermissionAndAccess(ctx as never, serviceId, {
		domain: ["create"],
	});
	await assertCanManageDns(ctx);
	return domain;
};

// Without a service the target is the panel domain, which only instance admins edit.
const assertDnsTargetAccess = async (
	ctx: Parameters<typeof checkServicePermissionAndAccess>[0] & {
		user: { role: string };
	},
	serviceId: string | undefined,
) => {
	if (serviceId) {
		await checkServicePermissionAndAccess(ctx, serviceId, {
			domain: ["read"],
		});
		return;
	}
	if (IS_CLOUD || (ctx.user.role !== "owner" && ctx.user.role !== "admin")) {
		throw new TRPCError({ code: "FORBIDDEN", message: "Permission denied" });
	}
};

export const domainRouter = createTRPCRouter({
	create: protectedProcedure
		.input(apiCreateDomain)
		.mutation(async ({ input, ctx }) => {
			try {
				if (
					!input.applicationId &&
					!input.composeId &&
					!input.previewDeploymentId
				) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "A target service is required",
					});
				}
				if (input.composeId) {
					await checkServicePermissionAndAccess(ctx, input.composeId, {
						domain: ["create"],
					});
				}
				if (input.applicationId) {
					await checkServicePermissionAndAccess(ctx, input.applicationId, {
						domain: ["create"],
					});
				}
				if (input.previewDeploymentId) {
					const preview = await findPreviewDeploymentById(
						input.previewDeploymentId,
					);
					await checkServicePermissionAndAccess(ctx, preview.applicationId, {
						domain: ["create"],
					});
				}
				assertDomainAllowed(await getDomainRestriction(ctx), input);
				const { dnsProxied, ...domainInput } = input;
				if (domainInput.dnsProviderId) {
					await assertDnsLinkAllowed(ctx, {
						...domainInput,
						dnsProviderId: domainInput.dnsProviderId,
					});
				}
				const domain = await createDomain(domainInput);
				await audit(ctx, {
					action: "create",
					resourceType: "domain",
					resourceId: domain.domainId,
					resourceName: domain.host,
				});
				let dnsSync: DomainDnsSyncResult | null = null;
				if (domain.dnsProviderId) {
					await updateDomainById(domain.domainId, {
						dns: pendingDnsState(dnsProxied ?? false),
					});
					dnsSync = await runDomainDnsSync(ctx, domain);
				}
				return {
					...domain,
					dnsSync,
					certificateConflicts: await findDomainCertificateConflicts(domain),
				};
			} catch (error) {
				if (error instanceof TRPCError && error.code === "FORBIDDEN") {
					throw error;
				}
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Error creating the domain",
					cause: error,
				});
			}
		}),
	byApplicationId: protectedProcedure
		.input(apiFindOneApplication)
		.query(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.applicationId, {
				domain: ["read"],
			});
			return await findDomainsByApplicationId(input.applicationId);
		}),
	byComposeId: protectedProcedure
		.input(apiFindCompose)
		.query(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.composeId, {
				domain: ["read"],
			});
			return await findDomainsByComposeId(input.composeId);
		}),
	generateDomain: withPermission("domain", "create")
		.input(z.object({ appName: z.string(), serverId: z.string().optional() }))
		.mutation(async ({ input, ctx }) => {
			if (input.serverId) {
				await findServerInOrganization(
					input.serverId,
					ctx.session.activeOrganizationId,
				);
			}
			return generateTraefikMeDomain(
				input.appName,
				ctx.user.ownerId,
				input.serverId,
			);
		}),
	restriction: protectedProcedure.query(({ ctx }) => getDomainRestriction(ctx)),
	canGenerateTraefikMeDomains: withPermission("domain", "read")
		.input(z.object({ serverId: z.string() }))
		.query(async ({ input, ctx }) => {
			if (input.serverId) {
				const server = await findServerInOrganization(
					input.serverId,
					ctx.session.activeOrganizationId,
				);
				return server.ipAddress;
			}
			const settings = await getWebServerSettings();
			return settings?.serverIp || "";
		}),

	update: protectedProcedure
		.input(apiUpdateDomain)
		.mutation(async ({ input, ctx }) => {
			const currentDomain = await findDomainById(input.domainId);
			const serviceId = currentDomain.applicationId || currentDomain.composeId;
			if (serviceId) {
				await checkServicePermissionAndAccess(ctx, serviceId, {
					domain: ["create"],
				});
			} else if (currentDomain.previewDeploymentId) {
				const preview = await findPreviewDeploymentById(
					currentDomain.previewDeploymentId,
				);
				await checkServicePermissionAndAccess(ctx, preview.applicationId, {
					domain: ["create"],
				});
			}

			const restriction = await getDomainRestriction(ctx);
			if (restriction) {
				const next = {
					host: input.host ?? currentDomain.host,
					https: input.https ?? currentDomain.https,
				};
				const enabling = input.enabled === true && !currentDomain.enabled;
				if (next.host !== currentDomain.host || enabling) {
					assertDomainAllowed(restriction, next);
				} else if (
					restriction.requireHttps &&
					currentDomain.https &&
					!next.https
				) {
					throw new TRPCError({
						code: "FORBIDDEN",
						message: "Your role requires HTTPS on domains",
					});
				}
			}

			const { dnsProxied, releaseDnsRecord, ...domainInput } = input;
			const nextHost = domainInput.host ?? currentDomain.host;
			const nextProviderId =
				domainInput.dnsProviderId !== undefined
					? domainInput.dnsProviderId
					: currentDomain.dnsProviderId;
			const providerChanged = nextProviderId !== currentDomain.dnsProviderId;
			const hostChanged =
				normalizeDnsName(nextHost) !== normalizeDnsName(currentDomain.host);
			const proxiedChanged =
				dnsProxied !== undefined &&
				dnsProxied !== (currentDomain.dns?.proxied ?? false);
			const relinking = !!nextProviderId && (providerChanged || hostChanged);

			if (currentDomain.dnsProviderId && (providerChanged || hostChanged)) {
				await assertCanManageDns(ctx);
			}
			if (relinking) {
				await assertDnsLinkAllowed(ctx, {
					...currentDomain,
					host: nextHost,
					dnsProviderId: nextProviderId,
				});
			} else if (nextProviderId && proxiedChanged) {
				await assertCanManageDns(ctx);
			}

			if (
				currentDomain.dnsProviderId &&
				(providerChanged || hostChanged) &&
				releaseDnsRecord !== false
			) {
				// Saving anyway would drop the only reference to the record Dokploy created.
				await releaseDomainDns(currentDomain.domainId).catch((error) => {
					throw new TRPCError({
						code: "CONFLICT",
						message: `The DNS record ${currentDomain.dns?.record?.name ?? currentDomain.host} couldn't be removed: ${error instanceof Error ? error.message : "unknown error"}. Try again, or stop managing it and keep the record.`,
					});
				});
			}

			const proxied = dnsProxied ?? currentDomain.dns?.proxied ?? false;
			const dnsUpdate = !nextProviderId
				? providerChanged
					? { dns: null }
					: {}
				: relinking
					? { dnsProviderId: nextProviderId, dns: pendingDnsState(proxied) }
					: proxiedChanged && currentDomain.dns
						? { dns: { ...currentDomain.dns, proxied } }
						: {};

			const result = await updateDomainById(input.domainId, {
				...domainInput,
				...dnsUpdate,
			});
			const domain = await findDomainById(input.domainId);
			await audit(ctx, {
				action: "update",
				resourceType: "domain",
				resourceId: domain.domainId,
				resourceName: domain.host,
			});
			if (domain.applicationId) {
				const application = await findApplicationById(domain.applicationId);
				await manageDomain(application, domain);
			} else if (domain.previewDeploymentId) {
				const previewDeployment = await findPreviewDeploymentById(
					domain.previewDeploymentId,
				);
				const application = await findApplicationById(
					previewDeployment.applicationId,
				);
				application.appName = previewDeployment.appName;
				await manageDomain(application, domain);
			}
			const dnsSync =
				nextProviderId && (relinking || proxiedChanged)
					? await runDomainDnsSync(ctx, domain)
					: null;
			return {
				...result,
				dnsSync,
				certificateConflicts: await findDomainCertificateConflicts(domain),
			};
		}),
	toggleEnable: protectedProcedure
		.input(apiFindDomain)
		.mutation(async ({ input, ctx }) => {
			const currentDomain = await findDomainById(input.domainId);
			const serviceId = currentDomain.applicationId || currentDomain.composeId;
			if (serviceId) {
				await checkServicePermissionAndAccess(ctx, serviceId, {
					domain: ["create"],
				});
			} else if (currentDomain.previewDeploymentId) {
				const preview = await findPreviewDeploymentById(
					currentDomain.previewDeploymentId,
				);
				await checkServicePermissionAndAccess(ctx, preview.applicationId, {
					domain: ["create"],
				});
			}

			if (!currentDomain.enabled) {
				assertDomainAllowed(await getDomainRestriction(ctx), currentDomain);
			}

			const result = await updateDomainById(input.domainId, {
				enabled: !currentDomain.enabled,
			});
			const domain = await findDomainById(input.domainId);
			await audit(ctx, {
				action: "update",
				resourceType: "domain",
				resourceId: domain.domainId,
				resourceName: domain.host,
			});

			// Applications apply instantly through the traefik file provider:
			// manageDomain creates the router when enabled and removes it when
			// disabled. Compose domains are docker labels and only change on the
			// next deployment, so we just persist the flag here.
			if (domain.applicationId) {
				const application = await findApplicationById(domain.applicationId);
				await manageDomain(application, domain);
			} else if (domain.previewDeploymentId) {
				const previewDeployment = await findPreviewDeploymentById(
					domain.previewDeploymentId,
				);
				const application = await findApplicationById(
					previewDeployment.applicationId,
				);
				application.appName = previewDeployment.appName;
				await manageDomain(application, domain);
			}

			return {
				...result,
				requiresRedeploy: domain.domainType === "compose",
			};
		}),
	one: protectedProcedure.input(apiFindDomain).query(async ({ input, ctx }) => {
		const domain = await findDomainById(input.domainId);
		const serviceId = domain.applicationId || domain.composeId;
		if (serviceId) {
			await checkServicePermissionAndAccess(ctx, serviceId, {
				domain: ["read"],
			});
		} else if (domain.previewDeploymentId) {
			const preview = await findPreviewDeploymentById(
				domain.previewDeploymentId,
			);
			await checkServicePermissionAndAccess(ctx, preview.applicationId, {
				domain: ["read"],
			});
		}
		return domain;
	}),
	delete: protectedProcedure
		.input(apiFindDomain.extend({ force: z.boolean().optional() }))
		.mutation(async ({ input, ctx }) => {
			const domain = await findDomainById(input.domainId);
			const serviceId = domain.applicationId || domain.composeId;
			if (serviceId) {
				await checkServicePermissionAndAccess(ctx, serviceId, {
					domain: ["delete"],
				});
			} else if (domain.previewDeploymentId) {
				const preview = await findPreviewDeploymentById(
					domain.previewDeploymentId,
				);
				await checkServicePermissionAndAccess(ctx, preview.applicationId, {
					domain: ["delete"],
				});
			}

			if (domain.dnsProviderId) {
				try {
					await releaseDomainDns(domain.domainId);
				} catch (error) {
					if (!input.force) {
						throw new TRPCError({
							code: "CONFLICT",
							message: `The DNS record ${domain.dns?.record?.name ?? domain.host} couldn't be deleted: ${error instanceof Error ? error.message : "unknown error"}`,
						});
					}
				}
			}

			const result = await removeDomainById(input.domainId);
			await audit(ctx, {
				action: "delete",
				resourceType: "domain",
				resourceId: domain.domainId,
				resourceName: domain.host,
			});

			if (domain.applicationId) {
				const application = await findApplicationById(domain.applicationId);
				await removeDomain(application, domain.uniqueConfigKey);
			}

			return result;
		}),

	dnsCandidates: protectedProcedure
		.input(
			z.object({ host: z.string(), serviceId: z.string().min(1).optional() }),
		)
		.query(async ({ input, ctx }) => {
			await assertDnsTargetAccess(ctx, input.serviceId);
			if (
				!isDnsAutomatableHost(input.host) ||
				!(await hasPermission(ctx, { dnsProvider: ["read"] }))
			) {
				return [];
			}
			const providers = await findDnsProvidersByOrganizationId(
				ctx.session.activeOrganizationId,
			);
			const results = await Promise.all(
				providers.map(async (provider) => {
					try {
						const zone = findZoneForHost(
							await getProviderZones(provider),
							input.host,
						);
						return zone
							? {
									dnsProviderId: provider.dnsProviderId,
									name: provider.name,
									providerType: provider.providerType,
									zoneName: normalizeDnsName(zone.name),
									error: null,
								}
							: null;
					} catch (error) {
						return {
							dnsProviderId: provider.dnsProviderId,
							name: provider.name,
							providerType: provider.providerType,
							zoneName: null,
							error:
								error instanceof Error ? error.message : "Error listing zones",
						};
					}
				}),
			);
			return results
				.filter((result) => result !== null)
				.sort(
					(a, b) => (b.zoneName?.length ?? -1) - (a.zoneName?.length ?? -1),
				);
		}),

	planDns: protectedProcedure
		.input(
			z.object({
				host: z.string().min(1),
				dnsProviderId: z.string().min(1),
				serviceId: z.string().min(1).optional(),
				serviceType: z.enum(["application", "compose"]).optional(),
				domainId: z.string().optional(),
			}),
		)
		.query(async ({ input, ctx }) => {
			await assertDnsTargetAccess(ctx, input.serviceId);
			if (!(await hasPermission(ctx, { dnsProvider: ["read"] }))) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Permission denied",
				});
			}
			const provider = await findDnsProviderInOrganization(
				input.dnsProviderId,
				ctx.session.activeOrganizationId,
			);
			if (!input.serviceId) {
				const settings = await getWebServerSettings();
				return await previewDomainDns({
					provider,
					host: input.host,
					serverId: null,
					state:
						settings?.dnsProviderId === provider.dnsProviderId
							? settings.dns
							: null,
				});
			}
			const service =
				input.serviceType === "application"
					? await findApplicationById(input.serviceId)
					: await findComposeById(input.serviceId);
			const domain = input.domainId
				? await findDomainById(input.domainId)
				: null;
			const ownsDomain =
				domain &&
				(domain.applicationId === input.serviceId ||
					domain.composeId === input.serviceId) &&
				domain.dnsProviderId === provider.dnsProviderId;
			return await previewDomainDns({
				provider,
				host: input.host,
				serverId: service.serverId ?? null,
				state: ownsDomain ? domain.dns : null,
			});
		}),

	syncDns: protectedProcedure
		.input(apiFindDomain)
		.mutation(async ({ input, ctx }) => {
			const domain = await findLinkedDomainForDns(ctx, input.domainId);
			return await runDomainDnsSync(ctx, domain);
		}),

	replaceDns: protectedProcedure
		.use(requireSensitiveVerification)
		.input(apiFindDomain)
		.mutation(async ({ input, ctx }) => {
			const domain = await findLinkedDomainForDns(ctx, input.domainId);
			return await runDomainDnsSync(ctx, domain, { replace: true });
		}),

	validateDomain: withPermission("domain", "read")
		.input(
			z.object({
				domain: z.string(),
				serverId: z.string().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (input.serverId) {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to access this server",
					});
				}
			}

			const expectedIps = await getServerIpCandidates(input.serverId);
			return validateDomain(input.domain, expectedIps);
		}),
});
