import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	mode: "service",
	commands: [] as string[],
	events: null as unknown as import("node:events").EventEmitter,
	getEvents: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(async (command: string) => {
		mocks.commands.push(command);
		return { stdout: command.includes("RESOURCE_NAME") ? mocks.mode : "" };
	}),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			compose: { findMany: vi.fn(async () => [{ appName: "myapp" }]) },
		},
	},
}));

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<object>()),
	docker: { getEvents: mocks.getEvents },
}));

import { keepTraefikServiceConnected } from "@dokploy/server/services/settings";

const reconnects = () =>
	mocks.commands.filter((c) => c.includes("docker network connect myapp"))
		.length;

beforeEach(() => {
	vi.useRealTimers();
	mocks.commands = [];
	mocks.getEvents.mockReset().mockImplementation(async () => {
		mocks.events = new EventEmitter();
		return mocks.events;
	});
});

describe("keepTraefikServiceConnected", () => {
	it("does nothing when Traefik is a standalone container", async () => {
		mocks.mode = "standalone";
		await keepTraefikServiceConnected();
		expect(mocks.getEvents).not.toHaveBeenCalled();
		expect(reconnects()).toBe(0);
	});

	it("reconnects on startup and whenever Swarm starts a new Traefik task", async () => {
		mocks.mode = "service";
		await keepTraefikServiceConnected();
		expect(mocks.getEvents).toHaveBeenCalledWith({
			filters: {
				type: ["container"],
				event: ["start"],
				label: ["com.docker.swarm.service.name=dokploy-traefik"],
			},
		});
		expect(reconnects()).toBe(1);

		mocks.events.emit("data", Buffer.from("{}"));
		await vi.waitFor(() => expect(reconnects()).toBe(2));
	});

	it("watches again after the event stream drops", async () => {
		vi.useFakeTimers();
		mocks.mode = "service";
		await keepTraefikServiceConnected();
		const first = mocks.events;

		expect(() =>
			first.emit("error", new Error("socket hang up")),
		).not.toThrow();
		first.emit("close");
		await vi.advanceTimersByTimeAsync(5000);

		expect(mocks.getEvents).toHaveBeenCalledTimes(2);
		expect(reconnects()).toBe(2);
		mocks.events.emit("data", Buffer.from("{}"));
		await vi.waitFor(() => expect(reconnects()).toBe(3));
	});

	it("retries when Docker is not reachable yet", async () => {
		vi.useFakeTimers();
		mocks.mode = "service";
		mocks.getEvents.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
		await keepTraefikServiceConnected();
		expect(reconnects()).toBe(0);

		await vi.advanceTimersByTimeAsync(5000);
		expect(mocks.getEvents).toHaveBeenCalledTimes(2);
		expect(reconnects()).toBe(1);
	});
});
