import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getServerHealth } from "@dokploy/server/services/server-health";
import { execAsync } from "@dokploy/server/utils/process/execAsync";
import { describe, expect, test, vi } from "vitest";

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	execAsync: vi.fn(async () => ({ stdout: "{}", stderr: "" })),
}));

const meminfoKb = (key: string) => {
	const line = readFileSync("/proc/meminfo", "utf-8")
		.split("\n")
		.find((l) => l.startsWith(`${key}:`));
	return Number(line?.split(/\s+/)[1]);
};

describe.runIf(process.platform === "linux")("server health memory", () => {
	test("reads memory without free, which the Dokploy image lacks", async () => {
		await getServerHealth("org-id");
		const script = vi.mocked(execAsync).mock.calls[0]?.[0] ?? "";
		const memLines = script
			.split("\n")
			.filter((line) => /^mem(Total|Used)=/.test(line))
			.join("\n");

		const binDir = mkdtempSync(join(tmpdir(), "health-bin-"));
		try {
			const awk = ["/usr/bin/awk", "/bin/awk"].find((p) => existsSync(p));
			symlinkSync(awk as string, join(binDir, "awk"));
			const [total, used] = execFileSync(
				"/bin/sh",
				["-c", `${memLines}\necho "$memTotal $memUsed"`],
				{ env: { ...process.env, PATH: binDir }, encoding: "utf-8" },
			)
				.trim()
				.split(" ")
				.map(Number);

			const totalBytes = meminfoKb("MemTotal") * 1024;
			expect(total).toBe(totalBytes);
			expect(used).toBeGreaterThan(0);
			expect(used).toBeLessThan(totalBytes);
		} finally {
			rmSync(binDir, { recursive: true, force: true });
		}
	});
});
