import { EventEmitter } from "node:events";
import {
	openSshChannel,
	retireSshConnections,
} from "@dokploy/server/utils/process/sshPool";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { clients, FakeClient } = await vi.hoisted(async () => {
	const { EventEmitter } = await import("node:events");
	const clients: InstanceType<typeof FakeClient>[] = [];
	class FakeClient extends EventEmitter {
		end = vi.fn();
		constructor() {
			super();
			clients.push(this);
		}
		connect() {
			queueMicrotask(() => this.emit("ready"));
		}
	}
	return { clients, FakeClient };
});

vi.mock("ssh2", () => ({ Client: FakeClient }));

const server = {
	serverId: "s1",
	ipAddress: "10.0.0.1",
	port: 22,
	username: "root",
	sshKey: { privateKey: "key" },
} as Parameters<typeof openSshChannel>[0];

const openChannel = (target = server) =>
	openSshChannel(target, (_client, done) =>
		done(undefined, new EventEmitter()),
	);

describe("ssh pool", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		clients.length = 0;
	});

	afterEach(() => {
		retireSshConnections("s1");
		vi.useRealTimers();
	});

	it("shares one connection between commands and closes it when idle", async () => {
		const first = await openChannel();
		const second = await openChannel();
		expect(clients).toHaveLength(1);

		first.channel.emit("close");
		vi.advanceTimersByTime(120_000);
		expect(clients[0]!.end).not.toHaveBeenCalled();

		second.channel.emit("close");
		vi.advanceTimersByTime(60_000);
		expect(clients[0]!.end).toHaveBeenCalledOnce();
	});

	it("opens another connection after 8 channels", async () => {
		await Promise.all(Array.from({ length: 9 }, () => openChannel()));
		expect(clients).toHaveLength(2);
	});

	it("does not reuse a connection when the server credentials change", async () => {
		await openChannel();
		await openChannel({ ...server, username: "deploy" });
		expect(clients).toHaveLength(2);
	});

	it("does not share a connection between servers with the same credentials", async () => {
		await openChannel();
		await openChannel({ ...server, serverId: "s2" });
		expect(clients).toHaveLength(2);
		retireSshConnections("s2");
	});

	it("does not reuse a dropped connection", async () => {
		await openChannel();
		clients[0]!.emit("close");
		await openChannel();
		expect(clients).toHaveLength(2);
	});

	it("retries on a new connection when the server refuses the channel", async () => {
		await openChannel();
		const { client } = await openSshChannel(server, (client, done) =>
			client === (clients[0] as unknown)
				? done(
						Object.assign(new Error("open failed"), { reason: 2 }),
						new EventEmitter(),
					)
				: done(undefined, new EventEmitter()),
		);
		expect(client).toBe(clients[1]);
	});

	it("does not retry when the command may have started", async () => {
		await openChannel();
		await expect(
			openSshChannel(server, (_client, done) =>
				done(new Error("Unable to exec"), new EventEmitter()),
			),
		).rejects.toThrow("Unable to exec");
		expect(clients).toHaveLength(1);
	});

	it("lets running commands finish on a retired connection", async () => {
		const { channel } = await openChannel();
		retireSshConnections("s1");
		expect(clients[0]!.end).not.toHaveBeenCalled();

		channel.emit("close");
		expect(clients[0]!.end).toHaveBeenCalledOnce();
	});
});
