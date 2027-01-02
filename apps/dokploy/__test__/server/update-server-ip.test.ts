import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vitest";
import { getServerIpLinkTarget } from "~/components/dashboard/project/database-connection";
import {
	fetchCurrentPublicIp,
	invalidateServerIpQueries,
	submitServerIp,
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

describe("submitServerIp", () => {
	test("blocks submission while public IP refresh is in flight", async () => {
		const mutateAsync = vi.fn(async () => undefined);
		const invalidateSettings = vi.fn(async () => undefined);
		const invalidateIp = vi.fn(async () => undefined);

		const submitted = await submitServerIp({
			serverIp: "1.2.3.4",
			isFetchingPublicIp: true,
			mutateAsync,
			utils: {
				settings: {
					getWebServerSettings: { invalidate: invalidateSettings },
					getIp: { invalidate: invalidateIp },
				},
			},
		});

		expect(submitted).toBe(false);
		expect(mutateAsync).not.toHaveBeenCalled();
		expect(invalidateSettings).not.toHaveBeenCalled();
		expect(invalidateIp).not.toHaveBeenCalled();
	});

	test("saves the IP and invalidates queries once refresh is not in flight", async () => {
		const mutateAsync = vi.fn(async () => undefined);
		const invalidateSettings = vi.fn(async () => undefined);
		const invalidateIp = vi.fn(async () => undefined);

		const submitted = await submitServerIp({
			serverIp: "198.51.100.42",
			isFetchingPublicIp: false,
			mutateAsync,
			utils: {
				settings: {
					getWebServerSettings: { invalidate: invalidateSettings },
					getIp: { invalidate: invalidateIp },
				},
			},
		});

		expect(submitted).toBe(true);
		expect(mutateAsync).toHaveBeenCalledWith({ serverIp: "198.51.100.42" });
		expect(invalidateSettings).toHaveBeenCalledTimes(1);
		expect(invalidateIp).toHaveBeenCalledTimes(1);
	});
});
