import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	commands: [] as string[],
	events: null as unknown as import("node:events").EventEmitter,
	getEvents: vi.fn(),
	inspect: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(async (command: string) => {
		mocks.commands.push(command);
		return { stdout: "" };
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
	docker: {
		getEvents: mocks.getEvents,
		getContainer: () => ({ inspect: mocks.inspect }),
	},
}));

import { keepTraefikServiceConnected } from "@dokploy/server/services/settings";

const reconnects = () =>
	mocks.commands.filter((c) => c.includes("docker network connect myapp"))
		.length;

const standalone = (exists: boolean) =>
	exists
		? mocks.inspect.mockResolvedValue({ Name: "/dokploy-traefik" })
		: mocks.inspect.mockRejectedValue(new Error("no such container"));

beforeEach(() => {
	vi.useRealTimers();
	mocks.commands = [];
	standalone(false);
	mocks.getEvents.mockReset().mockImplementation(async () => {
		mocks.events = new EventEmitter();
		return mocks.events;
	});
});

describe("keepTraefikServiceConnected", () => {
	it("does nothing when Traefik is a standalone container", async () => {
		standalone(true);
		await keepTraefikServiceConnected();
		expect(mocks.getEvents).not.toHaveBeenCalled();
		expect(reconnects()).toBe(0);
	});

	it("reconnects on startup and whenever Swarm starts a new Traefik task", async () => {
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

	it("keeps trying when Docker is not reachable at startup", async () => {
		vi.useFakeTimers();
		mocks.inspect.mockRejectedValue(new Error("connect ECONNREFUSED"));
		mocks.getEvents.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
		await keepTraefikServiceConnected();
		expect(reconnects()).toBe(0);

		await vi.advanceTimersByTimeAsync(5000);
		expect(mocks.getEvents).toHaveBeenCalledTimes(2);
		expect(reconnects()).toBe(1);
	});

	it("stops once Docker is back and Traefik is a standalone container", async () => {
		vi.useFakeTimers();
		mocks.inspect.mockRejectedValue(new Error("connect ECONNREFUSED"));
		mocks.getEvents.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
		await keepTraefikServiceConnected();

		standalone(true);
		await vi.advanceTimersByTimeAsync(15000);
		expect(mocks.getEvents).toHaveBeenCalledTimes(1);
		expect(reconnects()).toBe(0);
	});
});
