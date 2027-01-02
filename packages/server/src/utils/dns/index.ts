import type { DnsProviderConfig } from "@dokploy/server/db/schema";
import { arvancloudClient } from "./arvancloud";
import { cloudflareClient } from "./cloudflare";
import { digitaloceanClient } from "./digitalocean";
import { hetznerClient } from "./hetzner";
import { hostingerClient } from "./hostinger";
import { infomaniakClient } from "./infomaniak";
import { ovhClient } from "./ovh";
import { parspackClient } from "./parspack";
import { porkbunClient } from "./porkbun";
import { route53Client } from "./route53";
import type { DnsClient } from "./types";

const clients: Record<DnsProviderConfig["providerType"], DnsClient> = {
	cloudflare: cloudflareClient as DnsClient,
	route53: route53Client as DnsClient,
	porkbun: porkbunClient as DnsClient,
	infomaniak: infomaniakClient as DnsClient,
	ovh: ovhClient as DnsClient,
	hetzner: hetznerClient as DnsClient,
	digitalocean: digitaloceanClient as DnsClient,
	hostinger: hostingerClient as DnsClient,
	parspack: parspackClient as DnsClient,
	arvancloud: arvancloudClient as DnsClient,
};

export const getDnsClient = (providerType: DnsProviderConfig["providerType"]) =>
	clients[providerType];

export * from "./types";
