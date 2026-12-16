import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

const mockExecFile = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({
	execFile: mockExecFile,
}));

const mockSpawn = vi.hoisted(() => vi.fn());
vi.mock("node-pty", () => ({ spawn: mockSpawn }));

const mockFindServerById = vi.hoisted(() => vi.fn());
vi.mock("@dokploy/server", () => ({
	isAuditStreamEnabled: () => false,
	IS_CLOUD: false,
	findServerById: mockFindServerById,
	validateRequest: vi.fn(async () => ({
		user: { id: "user-1" },
		session: { activeOrganizationId: "org-1" },
	})),
}));

const mockCanAccess = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/server/wss/authorize", () => ({
	canAccessDockerOverWss: mockCanAccess,
}));

const mockBelongs = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/server/wss/container-ownership", () => ({
	containerBelongsToService: mockBelongs,
}));

const mockSshExec = vi.hoisted(() => vi.fn());
const mockSshConnect = vi.hoisted(() => vi.fn());
const mockSshDestroy = vi.hoisted(() => vi.fn());
const mockSshEnd = vi.hoisted(() => vi.fn());

vi.mock("ssh2", async () => {
	const { EventEmitter: EE } = await import("node:events");
	class MockClient extends EE {
		connect = mockSshConnect.mockImplementation(() => {
			queueMicrotask(() => this.emit("ready"));
			return this;
		});
		exec = mockSshExec;
		destroy = mockSshDestroy;
		end = mockSshEnd;
	}
	return { Client: MockClient };
});

import {
	primeAttachLogs,
	setupDockerContainerTerminalWebSocketServer,
} from "@/server/wss/docker-container-terminal";

let server: http.Server;
let base: string;

beforeEach(async () => {
	vi.clearAllMocks();
	mockCanAccess.mockResolvedValue(true);
	mockBelongs.mockResolvedValue(true);
	mockFindServerById.mockResolvedValue({
		serverId: "srv-1",
		organizationId: "org-1",
		sshKeyId: "key-1",
		ipAddress: "127.0.0.1",
		port: 22,
		username: "root",
		sshKey: { privateKey: "PRIVATE_KEY" },
	});
	mockExecFile.mockImplementation((_cmd, _args, _opts, cb) => {
		cb(null, "boot line 1\n", "");
	});
	mockSpawn.mockReturnValue({
		onData: vi.fn(),
		onExit: vi.fn(),
		kill: vi.fn(),
		resize: vi.fn(),
		write: vi.fn(),
	});
	mockSshExec.mockImplementation((_cmd, _opts, cb) => {
		const stream = Object.assign(new EventEmitter(), {
			stderr: new EventEmitter(),
			setWindow: vi.fn(),
			write: vi.fn(),
		});
		cb(null, stream);
	});

	server = http.createServer();
	setupDockerContainerTerminalWebSocketServer(server);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const { port } = server.address() as AddressInfo;
	base = `ws://127.0.0.1:${port}/docker-container-terminal`;
});

afterEach(async () => {
	await new Promise((r) => server.close(r));
});

const connectAndWait = (query: string) =>
	new Promise<{ code: number | null; messages: string[] }>((resolve) => {
		const messages: string[] = [];
		const ws = new WebSocket(`${base}?${query}`);
		ws.on("message", (data) => messages.push(data.toString()));
		ws.once("close", (code) => resolve({ code, messages }));
		setTimeout(() => {
			resolve({ code: null, messages });
			ws.close();
		}, 150);
	});

describe("docker container terminal websocket", () => {
	it("primes logs and spawns docker attach --sig-proxy=false locally", async () => {
		const res = await connectAndWait(
			"containerId=mc-server&activeWay=attach&tail=100&cols=120&rows=36",
		);
		expect(res.code).toBeNull();
		expect(res.messages).toContain("boot line 1\n");
		expect(mockExecFile).toHaveBeenCalledWith(
			"docker",
			["logs", "--tail", "100", "mc-server"],
			expect.objectContaining({
				encoding: "utf8",
				maxBuffer: 2 * 1024 * 1024,
				timeout: 5000,
				signal: expect.any(AbortSignal),
			}),
			expect.any(Function),
		);
		expect(mockSpawn).toHaveBeenCalledWith(
			"docker",
			["attach", "--sig-proxy=false", "mc-server"],
			{ cols: 120, rows: 36 },
		);
	});

	it("skips log priming when tail=0 in local attach mode", async () => {
		const res = await connectAndWait(
			"containerId=mc-server&activeWay=attach&tail=0",
		);
		expect(res.code).toBeNull();
		expect(mockExecFile).not.toHaveBeenCalled();
		expect(mockSpawn).toHaveBeenCalledWith(
			"docker",
			["attach", "--sig-proxy=false", "mc-server"],
			{ cols: 80, rows: 24 },
		);
	});

	it("preserves docker exec behavior for shell tabs", async () => {
		const res = await connectAndWait("containerId=mc-server&activeWay=bash");
		expect(res.code).toBeNull();
		expect(mockExecFile).not.toHaveBeenCalled();
		expect(mockSpawn).toHaveBeenCalledWith(
			"docker",
			["exec", "-it", "-w", "/", "mc-server", "bash"],
			{ cols: 80, rows: 24 },
		);
	});

	it("runs docker logs + exec docker attach --sig-proxy=false over remote SSH", async () => {
		const res = await connectAndWait(
			"containerId=mc-server&activeWay=attach&tail=100&serverId=srv-1&cols=100&rows=30",
		);
		expect(res.code).toBeNull();
		expect(mockSshConnect).toHaveBeenCalled();
		expect(mockSshExec).toHaveBeenCalledWith(
			"docker logs --tail 100 mc-server 2>&1; exec docker attach --sig-proxy=false mc-server",
			{ pty: { cols: 100, rows: 30 } },
			expect.any(Function),
		);
	});

	it("rejects invalid tail, containerId, shell, and unauthorized requests", async () => {
		expect(
			(await connectAndWait("containerId=mc-server&activeWay=attach&tail=bad"))
				.code,
		).toBe(4000);
		expect(
			(await connectAndWait("containerId=bad;id&activeWay=attach")).code,
		).toBe(4000);
		expect(
			(await connectAndWait("containerId=mc-server&activeWay=python")).code,
		).toBe(4000);

		mockBelongs.mockResolvedValueOnce(false);
		expect(
			(
				await connectAndWait(
					"containerId=other&activeWay=attach&serviceId=svc-1",
				)
			).code,
		).toBe(4003);
		expect(mockSpawn).not.toHaveBeenCalled();
	});

	it("cancels stalled log priming when websocket closes", async () => {
		const killChild = vi.fn();
		mockExecFile.mockImplementationOnce(() => ({ kill: killChild }));

		const ws = new WebSocket(
			`${base}?containerId=mc-server&activeWay=attach&tail=100`,
		);
		await new Promise<void>((resolve) => ws.once("open", () => resolve()));
		await new Promise((r) => setTimeout(r, 20));
		ws.close();
		await new Promise((r) => setTimeout(r, 30));

		expect(killChild).toHaveBeenCalled();
		expect(mockSpawn).not.toHaveBeenCalled();
	});

	it("resolves primeAttachLogs on timeout and kills stalled child", async () => {
		const killChild = vi.fn();
		mockExecFile.mockImplementationOnce(() => ({ kill: killChild }));

		const controller = new AbortController();
		const output = await primeAttachLogs(
			"mc-server",
			"100",
			controller.signal,
			25,
		);

		expect(output).toBe("");
		expect(killChild).toHaveBeenCalled();
	});
});
