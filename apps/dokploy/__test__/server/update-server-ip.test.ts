import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vitest";
import { getServerIpLinkTarget } from "~/components/dashboard/project/database-connection";
import {
	fetchCurrentPublicIp,
	invalidateServerIpQueries,
} from "~/components/dashboard/settings/web-server/update-server-ip";

describe("getServerIpLinkTarget", () => {
	test.each([null, undefined, ""])(
		"routes local databases (%s) to the local infrastructure page",
		(serverId) => {
			expect(getServerIpLinkTarget(serverId)).toEqual({
				to: "/infrastructure/$serverId",
				params: { serverId: "local" },
			});
		},
	);

	test("routes remote databases to that server's infrastructure page", () => {
		expect(getServerIpLinkTarget("srv_123")).toEqual({
			to: "/infrastructure/$serverId",
			params: { serverId: "srv_123" },
		});
	});
});

describe("invalidateServerIpQueries", () => {
	test("invalidates both getWebServerSettings and getIp within staleTime", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { staleTime: 5000 } },
		});
		let storedIp = "203.0.113.10";

		const settingsKey = ["settings", "getWebServerSettings"];
		const ipKey = ["settings", "getIp"];

		await queryClient.fetchQuery({
			queryKey: settingsKey,
			queryFn: async () => ({ serverIp: storedIp }),
		});
		await queryClient.fetchQuery({
			queryKey: ipKey,
			queryFn: async () => storedIp,
		});

		storedIp = "198.51.100.42";

		await invalidateServerIpQueries({
			settings: {
				getWebServerSettings: {
					invalidate: () =>
						queryClient.invalidateQueries({ queryKey: settingsKey }),
				},
				getIp: {
					invalidate: () => queryClient.invalidateQueries({ queryKey: ipKey }),
				},
			},
		});

		const freshSettings = await queryClient.fetchQuery({
			queryKey: settingsKey,
			queryFn: async () => ({ serverIp: storedIp }),
		});
		const freshIp = await queryClient.fetchQuery({
			queryKey: ipKey,
			queryFn: async () => storedIp,
		});

		expect(freshSettings).toEqual({ serverIp: "198.51.100.42" });
		expect(freshIp).toBe("198.51.100.42");
	});
});

describe("fetchCurrentPublicIp", () => {
	test("refetches and returns the latest public IP", async () => {
		const refetch = vi
			.fn()
			.mockResolvedValueOnce({ data: "203.0.113.10", isError: false })
			.mockResolvedValueOnce({ data: "198.51.100.42", isError: false });

		expect(await fetchCurrentPublicIp(refetch)).toBe("203.0.113.10");
		expect(await fetchCurrentPublicIp(refetch)).toBe("198.51.100.42");
		expect(refetch).toHaveBeenCalledTimes(2);
	});

	test("returns null when refetch fails or yields no IP", async () => {
		expect(
			await fetchCurrentPublicIp(async () => ({
				data: "203.0.113.10",
				isError: true,
			})),
		).toBeNull();
		expect(
			await fetchCurrentPublicIp(async () => ({ data: "", isError: false })),
		).toBeNull();
		expect(
			await fetchCurrentPublicIp(async () => ({ data: null, isError: false })),
		).toBeNull();
		expect(
			await fetchCurrentPublicIp(async () => ({
				data: undefined,
				isError: false,
			})),
		).toBeNull();
	});
});
