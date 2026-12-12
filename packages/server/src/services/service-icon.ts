import { setTimeout as delay } from "node:timers/promises";
import { db } from "@dokploy/server/db";
import { applications, compose, deployments } from "@dokploy/server/db/schema";
import { findDomainIcon } from "@dokploy/server/utils/service-icon/domain";
import {
	findSourceIcon,
	serviceCheckout,
} from "@dokploy/server/utils/service-icon/source";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Application } from "./application";
import type { Compose } from "./compose";
import type { Deployment } from "./deployment";
import type { Domain } from "./domain";

type Service = (Application | Compose) & {
	domains: Domain[];
	deployments: Pick<Deployment, "deploymentId" | "status" | "createdAt">[];
};

async function discoverIcon(service: Service, afterDeploy: boolean) {
	const checkout = serviceCheckout(service);
	const source =
		checkout && (await findSourceIcon(checkout).catch(() => undefined));
	if (source) return source;
	if (
		!service.domains.some(
			(domain) => domain.enabled && domain.domainType !== "preview",
		)
	) {
		return source;
	}

	// A completed Docker deploy can precede the first healthy Traefik route.
	const signal = AbortSignal.timeout(18_000);
	if (afterDeploy) await delay(1500, undefined, { ref: false });
	let icon = await findDomainIcon(service.domains, signal);
	if (afterDeploy && !icon) {
		await delay(6000, undefined, { ref: false });
		icon = await findDomainIcon(service.domains, signal);
	}
	return source === undefined && !icon ? undefined : icon;
}

export async function refreshServiceIcon(
	service: Service,
	deploymentId?: string,
): Promise<"found" | "missing" | "unavailable"> {
	try {
		const autoIcon = await discoverIcon(service, !!deploymentId);
		if (autoIcon === undefined) return "unavailable";
		const result = autoIcon ? "found" : "missing";
		// A delayed domain response must not overwrite a newer successful deploy.
		const isApp = "applicationId" in service;
		const expectedId =
			deploymentId ??
			service.deployments
				.filter((row) => row.status === "done")
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
				?.deploymentId ??
			null;
		const latest = db
			.select({ id: deployments.deploymentId })
			.from(deployments)
			.where(
				and(
					isApp
						? eq(deployments.applicationId, service.applicationId)
						: eq(deployments.composeId, service.composeId),
					eq(deployments.status, "done"),
				),
			)
			.orderBy(desc(deployments.createdAt))
			.limit(1);
		const current = sql`(${latest}) IS NOT DISTINCT FROM ${expectedId}`;
		const changed = sql`${isApp ? applications.autoIcon : compose.autoIcon} IS DISTINCT FROM ${autoIcon}`;
		if (isApp) {
			await db
				.update(applications)
				.set({ autoIcon })
				.where(
					and(
						eq(applications.applicationId, service.applicationId),
						current,
						changed,
					),
				);
		} else {
			await db
				.update(compose)
				.set({ autoIcon })
				.where(and(eq(compose.composeId, service.composeId), current, changed));
		}
		return result;
	} catch {
		console.warn("Could not refresh service favicon", service.appName);
		return "unavailable";
	}
}
