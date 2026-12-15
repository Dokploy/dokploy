import { getDokployUrl } from "../../services/admin";
import type { HttpLoadBalancerService } from "./file-types";

/**
 * Path of the built-in maintenance page served by the Dokploy panel.
 *
 * Maintenance mode keeps the domain, its router and its certificate intact and
 * only swaps the router's backend, so the visitor stays on the application's
 * domain and gets the 503 page from the panel instead of the application.
 */
export const MAINTENANCE_PAGE_PATH = "/api/maintenance";

export const maintenanceServiceName = (
	appName: string,
	uniqueConfigKey: number,
): string => `${appName}-maintenance-${uniqueConfigKey}`;

/** Absolute URL of the panel's maintenance page, reachable from the server's proxy. */
export const maintenancePageUrl = async (): Promise<string> =>
	`${await getDokployUrl()}${MAINTENANCE_PAGE_PATH}`;

/**
 * The panel answers on its own host, so the original Host header is not passed
 * through: a panel fronted by another proxy or CDN must see its own hostname.
 */
export const buildMaintenanceService = (
	pageUrl: string,
): { loadBalancer: HttpLoadBalancerService } => ({
	loadBalancer: {
		servers: [{ url: pageUrl }],
		passHostHeader: false,
	},
});
