import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { db } from "@dokploy/server/db";
import {
	applications,
	compose,
	deployments,
	environments,
	projects,
} from "@dokploy/server/db/schema";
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
		const autoIconHash =
			autoIcon &&
			createHash("sha256").update(autoIcon).digest("hex").slice(0, 32);
		const updated = isApp
			? await db
					.update(applications)
					.set({ autoIcon, autoIconHash })
					.where(
						and(eq(applications.applicationId, service.applicationId), current),
					)
					.returning({ id: applications.applicationId })
			: await db
					.update(compose)
					.set({ autoIcon, autoIconHash })
					.where(and(eq(compose.composeId, service.composeId), current))
					.returning({ id: compose.composeId });
		return updated.length ? result : "unavailable";
	} catch {
		console.warn("Could not refresh service favicon", service.appName);
		return "unavailable";
	}
}

export async function findServiceAutoIcon(
	serviceId: string,
	serviceType: "application" | "compose",
) {
	const table = serviceType === "application" ? applications : compose;
	const id =
		serviceType === "application"
			? applications.applicationId
			: compose.composeId;
	const [row] = await db
		.select({
			autoIcon: table.autoIcon,
			organizationId: projects.organizationId,
		})
		.from(table)
		.innerJoin(
			environments,
			eq(environments.environmentId, table.environmentId),
		)
		.innerJoin(projects, eq(projects.projectId, environments.projectId))
		.where(eq(id, serviceId));
	return row ?? null;
}
