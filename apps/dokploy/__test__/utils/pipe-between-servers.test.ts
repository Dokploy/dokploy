import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { openSshChannel, spawn } = vi.hoisted(() => ({
	openSshChannel: vi.fn(),
	spawn: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	spawn,
}));
vi.mock("@dokploy/server/services/server", () => ({
	findServerById: vi.fn(async (serverId: string) => ({
		serverId,
		sshKeyId: "key-1",
	})),
}));
vi.mock("@dokploy/server/utils/process/sshPool", () => ({ openSshChannel }));

const { pipeBetweenServers } = await import(
	"@dokploy/server/utils/process/remoteStream"
);

const createChannel = () => {
	const channel = Object.assign(new PassThrough(), {
		stderr: new PassThrough(),
		close: vi.fn(() => channel.emit("close", null)),
	});
	return channel;
};

beforeEach(() => {
	openSshChannel.mockReset();
	spawn.mockReset();
});

describe("pipeBetweenServers when one side cannot start", () => {
	it("closes the target when the source cannot be opened", async () => {
		const target = createChannel();
		openSshChannel
			.mockResolvedValueOnce({ channel: target })
			.mockRejectedValueOnce(new Error("source is down"));

		await expect(
			pipeBetweenServers({
				source: { serverId: "source", command: "echo hi" },
				target: { serverId: "target", command: "cat" },
			}),
		).rejects.toThrow("source is down");
		expect(target.close).toHaveBeenCalledOnce();
	});

	it("reports the source error when the local target cannot be stopped either", async () => {
		const target = Object.assign(new EventEmitter(), {
			pid: 1,
			stdin: new PassThrough(),
			stdout: new PassThrough(),
			stderr: new PassThrough(),
			kill: vi.fn(() => target.emit("error", new Error("kill EPERM"))),
		});
		spawn.mockReturnValue(target);
		openSshChannel.mockRejectedValueOnce(new Error("source is down"));

		const unhandled = vi.fn();
		process.on("unhandledRejection", unhandled);
		await expect(
			pipeBetweenServers({
				source: { serverId: "source", command: "echo hi" },
				target: { serverId: null, command: "cat" },
			}),
		).rejects.toThrow("source is down");
		await new Promise((resolve) => setImmediate(resolve));
		process.off("unhandledRejection", unhandled);

		expect(target.kill).toHaveBeenCalledOnce();
		expect(target.stdin.writableEnded).toBe(true);
		expect(unhandled).not.toHaveBeenCalled();
	});

	it("does not start the source when the target process cannot be started", async () => {
		// Node leaves out the pid and, for some errors, the streams.
		const child = new EventEmitter();
		spawn.mockImplementation(() => {
			process.nextTick(() => child.emit("error", new Error("spawn EMFILE")));
			return child;
		});

		await expect(
			pipeBetweenServers({
				source: { serverId: "source", command: "echo hi" },
				target: { serverId: null, command: "cat" },
			}),
		).rejects.toThrow("spawn EMFILE");
		expect(openSshChannel).not.toHaveBeenCalled();
	});
});
