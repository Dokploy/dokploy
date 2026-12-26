import { createDigitalOceanDroplet } from "@dokploy/server/utils/digitalocean";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const params = {
	name: "dokploy-test",
	size: "s-1vcpu-2gb",
	region: "nyc3",
	vpcId: "vpc-1",
	sshKeyId: 1,
	organizationId: "org-1",
	cloudServerId: "cs-1",
};

const created = () =>
	new Response(JSON.stringify({ droplet: { id: 4242, name: "dokploy-test" } }));

const subnetNotReady = () =>
	new Response(
		JSON.stringify({
			id: "not_found",
			message: "subnet status is not available",
		}),
		{ status: 404 },
	);

describe("droplet creation in a new VPC", () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubEnv("DIGITALOCEAN_TOKEN", "token");
		vi.stubEnv("DIGITALOCEAN_PROJECT_ID", "");
		vi.stubGlobal("fetch", fetchMock);
		fetchMock.mockReset();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it("waits for the VPC subnet and then creates the droplet", async () => {
		fetchMock
			.mockResolvedValueOnce(subnetNotReady())
			.mockResolvedValueOnce(subnetNotReady())
			.mockResolvedValueOnce(created());

		const pending = createDigitalOceanDroplet(params);
		await vi.runAllTimersAsync();

		expect((await pending).id).toBe(4242);
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it("gives up when the subnet never becomes available", async () => {
		fetchMock.mockImplementation(async () => subnetNotReady());

		const pending = createDigitalOceanDroplet(params);
		const assertion = expect(pending).rejects.toThrow(
			/subnet status is not available/,
		);
		await vi.runAllTimersAsync();

		await assertion;
		expect(fetchMock).toHaveBeenCalledTimes(8);
	});

	it("does not retry other errors", async () => {
		fetchMock.mockResolvedValueOnce(
			new Response(JSON.stringify({ message: "size is not available" }), {
				status: 422,
			}),
		);

		await expect(createDigitalOceanDroplet(params)).rejects.toThrow(
			/size is not available/,
		);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
