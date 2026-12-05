import { redirect } from "@tanstack/react-router";

// Shared classic components link to /dashboard routes; while a v2 page is on screen
// those links are sent to their v2 counterparts instead of leaving the new UI.
export const v2Session = { active: false };

const settingsSections: Record<string, string> = {
	server: "web-server",
	users: "members",
	"git-providers": "git",
	deployments: "builds",
};

const infrastructureSections: Record<string, string> = {
	docker: "containers",
	swarm: "swarm",
	traefik: "traefik",
	monitoring: "monitoring",
	requests: "requests",
	networks: "networks",
	sandboxes: "sandboxes",
};

export const redirectToV2 = (
	pathname: string,
	search: Record<string, unknown>,
) => {
	const parts = pathname.split("/").filter(Boolean).slice(1);
	const [first, second, third, fourth] = parts;
	const tab = typeof search.tab === "string" ? search.tab : undefined;

	if (parts.length === 0 || first === "home" || first === "projects") {
		return redirect({ to: "/v2/projects" });
	}

	if (
		first === "deployments" ||
		(first === "overview" && search.tab === "deployments")
	) {
		return redirect({
			to: "/v2/deployments",
			search: {
				subtab:
					search.tab === "queue" || search.subtab === "queue"
						? "queue"
						: undefined,
			},
		});
	}

	if (first === "project" && second && third === "environment" && fourth) {
		return redirect({
			to: "/v2/project/$projectId",
			params: { projectId: second },
			search: {
				environmentId: fourth,
				service: parts[6],
				tab: parts[6] ? tab : undefined,
			},
		});
	}

	if (first === "settings") {
		if (second === "dns" && third && fourth) {
			return redirect({
				to: "/v2/settings/dns/$dnsProviderId/$zoneId",
				params: { dnsProviderId: third, zoneId: fourth },
			});
		}
		if (second === "dns" && third) {
			return redirect({
				to: "/v2/settings/dns/$dnsProviderId",
				params: { dnsProviderId: third },
			});
		}
		return redirect({
			to: "/v2/settings",
			search: { section: second && (settingsSections[second] ?? second) },
		});
	}

	if (first === "sandboxes" && second) {
		return redirect({
			to: "/v2/sandbox/$sandboxId",
			params: { sandboxId: second },
		});
	}

	const section = first && infrastructureSections[first];
	if (section) {
		return redirect({ to: "/v2/infrastructure", search: { section } });
	}

	return null;
};
