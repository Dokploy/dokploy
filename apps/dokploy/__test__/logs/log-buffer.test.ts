import { describe, expect, it } from "vitest";
import { createLogBuffer } from "@/components/dashboard/docker/logs/utils";

const line = (message: string) => `2026-12-28T10:00:00.000000000Z ${message}`;
const rows = ({ logs }: ReturnType<ReturnType<typeof createLogBuffer>>) =>
	logs.map(({ id, message }) => [id, message]);

describe("createLogBuffer", () => {
	it("keeps the id of each line when older lines drop off", () => {
		const append = createLogBuffer(3);
		append(`${line("a")}\r\n${line("b")}\r\n${line("c")}\r\n`);
		const result = append(`${line("d")}\r\n`);

		expect(rows(result)).toEqual([
			[1, "b"],
			[2, "c"],
			[3, "d"],
		]);
		expect(result.added).toBe(1);
	});

	it("reuses the log objects of lines that stay", () => {
		const append = createLogBuffer(3);
		const before = append(`${line("a")}\n${line("b")}\n`).logs;
		const after = append(`${line("c")}\n`).logs;

		expect(after[0]).toBe(before[0]);
		expect(after[1]).toBe(before[1]);
	});

	it("completes a line split over two messages in the same row", () => {
		const append = createLogBuffer(10);
		const partial = append(`${line("first")}\n${line("hel")}`);
		expect(rows(partial)).toEqual([
			[0, "first"],
			[1, "hel"],
		]);
		expect(partial.added).toBe(1);

		const completed = append(`lo world\n${line("next")}\n`);
		expect(rows(completed)).toEqual([
			[0, "first"],
			[1, "hello world"],
			[2, "next"],
		]);
		expect(completed.added).toBe(2);
	});

	it("shows a message that never ends with a newline", () => {
		expect(rows(createLogBuffer(10)("SSH error: refused"))).toEqual([
			[0, "SSH error: refused"],
		]);
	});

	it("keeps only the latest lines when more than the limit arrive", () => {
		const append = createLogBuffer(100);
		let result = append("");
		for (let i = 0; i < 250; i++) result = append(`${line(`log ${i}`)}\n`);

		expect(result.logs).toHaveLength(100);
		expect(result.logs[0]?.message).toBe("log 150");
		expect(result.logs.at(-1)?.message).toBe("log 249");
	});

	it("counts an unfinished line towards the limit", () => {
		const append = createLogBuffer(2);
		expect(rows(append(`${line("a")}\n${line("b")}\n${line("par")}`))).toEqual([
			[1, "b"],
			[2, "par"],
		]);
	});
});
