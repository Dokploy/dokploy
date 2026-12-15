import { getDokployUrl } from "../../services/admin";
import type { HttpLoadBalancerService, HttpMiddleware } from "./file-types";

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

export const maintenanceMiddlewareName = (
	appName: string,
	uniqueConfigKey: number,
): string => `${appName}-maintenance-page-${uniqueConfigKey}`;

/**
 * Base URL of the panel, reachable from the server's proxy.
 *
 * Traefik ignores the path of a load-balancer server URL ("Paths in the
 * servers' url have no effect", Traefik HTTP services docs), so the path is
 * applied by the middleware below instead of being carried in this URL.
 */
export const maintenancePanelUrl = async (): Promise<string> =>
	await getDokployUrl();

/**
 * Rewrites whatever path the visitor asked for to the maintenance page, so a
 * request to `/`, `/api/foo` or any other path lands on the same 503 response.
 */
export const buildMaintenanceMiddleware = (): HttpMiddleware => ({
	replacePath: { path: MAINTENANCE_PAGE_PATH },
});

/**
 * The panel answers on its own host, so the original Host header is not passed
 * through: a panel fronted by another proxy or CDN must see its own hostname.
 */
export const buildMaintenanceService = (
	panelUrl: string,
): { loadBalancer: HttpLoadBalancerService } => ({
	loadBalancer: {
		servers: [{ url: panelUrl }],
		passHostHeader: false,
	},
});
