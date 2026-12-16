import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getServerHealth } from "@dokploy/server/services/server-health";
import { execAsync } from "@dokploy/server/utils/process/execAsync";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from "vitest";

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	execAsync: vi.fn(async () => ({ stdout: "{}", stderr: "" })),
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: vi.fn(async () => ({ listNetworks: async () => [] })),
}));

describe("server health memory", () => {
	let memLines = "";
	let dir: string;

	beforeAll(async () => {
		await getServerHealth("org-id");
		const script = vi.mocked(execAsync).mock.calls[0]?.[0] ?? "";
		memLines = script
			.split("\n")
			.filter((line) => /^mem(Total|Used)=/.test(line))
			.join("\n");
	});

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "health-mem-"));
		const awk = ["/usr/bin/awk", "/bin/awk"].find((p) => existsSync(p));
		symlinkSync(awk as string, join(dir, "awk"));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	// Only awk on PATH, like the Dokploy image, which has no procps (free).
	const readMemory = (meminfo: string) => {
		const meminfoPath = join(dir, "meminfo");
		writeFileSync(meminfoPath, meminfo);
		return execFileSync(
			"/bin/sh",
			[
				"-c",
				`${memLines.replaceAll("/proc/meminfo", '"$MEMINFO"')}\necho "$memTotal $memUsed"`,
			],
			{
				env: { ...process.env, PATH: dir, MEMINFO: meminfoPath },
				encoding: "utf-8",
			},
		)
			.trim()
			.split(" ")
			.map(Number);
	};

	test("reports total and used memory without free", () => {
		expect(
			readMemory(
				"MemTotal: 8000000 kB\nMemFree: 1000000 kB\nMemAvailable: 3000000 kB\n",
			),
		).toEqual([8000000 * 1024, 5000000 * 1024]);
	});

	test("reports all memory as used when none is available", () => {
		expect(
			readMemory("MemTotal: 8000000 kB\nMemFree: 0 kB\nMemAvailable: 0 kB\n"),
		).toEqual([8000000 * 1024, 8000000 * 1024]);
	});
});
