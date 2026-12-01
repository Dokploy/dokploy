import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("@dokploy/server/utils/process/execAsync")
		>();
	return {
		...actual,
		execAsync: mocks.execAsync,
		execAsyncRemote: mocks.execAsyncRemote,
	};
});

const {
	getContainersByAppNameMatch,
	getStackContainersByAppName,
	getServiceContainersByAppName,
} = await import("@dokploy/server/services/docker");

const divider = "__DOKPLOY_DIVIDER__";

// Docker prints the empty error of a healthy task as "Error: " and nothing after
// it, so the last line of the section only looks different because the trailing
// space is gone once the section is trimmed.
const stackTaskOutput = [
	"TASK : aaaa | Name: app.1 | Node: node1 | CurrentState: Running 42 seconds ago | Error: ",
	"TASK : bbbb | Name: app.2 | Node: node1 | CurrentState: Running a minute ago | Error: no suitable node",
	"TASK : cccc | Name: app.3 | Node: node2 | CurrentState: Running 2 minutes ago | Error: ",
].join("\n");

describe("getContainersByAppNameMatch", () => {
	beforeEach(() => {
		mocks.execAsyncRemote.mockReset();
	});

	it("does not report the error label as the error of a healthy last task", async () => {
		mocks.execAsyncRemote.mockResolvedValue({
			stdout: `${stackTaskOutput}\n${divider}\n`,
			stderr: "",
		});

		const containers = await getContainersByAppNameMatch(
			"app",
			"stack",
			"srv-1",
		);

		expect(containers.map((container) => container.status)).toEqual([
			"Running 42 seconds ago",
			"Running a minute ago (no suitable node)",
			"Running 2 minutes ago",
		]);
	});
});

describe("getStackContainersByAppName", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
	});

	it("keeps the error field empty for a healthy last task", async () => {
		mocks.execAsync.mockResolvedValue({
			stdout: [
				"CONTAINER ID : aaaa | Name: app.1 | State: running | Node: node1 | CurrentState: Running 42 seconds ago | Error: ",
				"CONTAINER ID : bbbb | Name: app.2 | State: running | Node: node1 | CurrentState: Running a minute ago | Error: no suitable node",
				"CONTAINER ID : cccc | Name: app.3 | State: running | Node: node2 | CurrentState: Running 2 minutes ago | Error: ",
			].join("\n"),
			stderr: "",
		});

		const containers = await getStackContainersByAppName("app");

		expect(containers.map((container) => container.error)).toEqual([
			"",
			"no suitable node",
			"",
		]);
	});
});

describe("getServiceContainersByAppName", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
	});

	it("keeps the error field empty for a healthy last task", async () => {
		mocks.execAsync.mockResolvedValue({
			stdout: [
				"CONTAINER ID : dddd | Name: app.1 | State: running | Node: node1 | CurrentState: Running 42 seconds ago | Error: ",
				"CONTAINER ID : eeee | Name: app.2 | State: running | Node: node1 | CurrentState: Running a minute ago | Error: ",
			].join("\n"),
			stderr: "",
		});

		const containers = await getServiceContainersByAppName("app");

		expect(containers.map((container) => container.error)).toEqual(["", ""]);
	});
});
