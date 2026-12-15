export const INFRA_SECTIONS = [
	"monitoring",
	"docker",
	"networks",
	"traefik",
	"security",
	"schedules",
	"requests",
	"sandboxes",
] as const;

export type InfraSection = (typeof INFRA_SECTIONS)[number];
