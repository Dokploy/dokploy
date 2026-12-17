import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unzipDrop } from "@dokploy/server";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TMP = path.join(os.tmpdir(), `dokploy-drop-validate-${process.pid}`);
const BASE_PATH = path.join(TMP, "base");
const APPLICATIONS_PATH = path.join(BASE_PATH, "applications");

vi.mock("@dokploy/server/constants", async (importOriginal) => {
	const actual = (await importOriginal()) as any;
	return {
		...actual,
		paths: () => ({ ...actual.paths(), BASE_PATH, APPLICATIONS_PATH }),
	};
});

if (typeof window === "undefined") {
	const undici = require("undici");
	globalThis.File = undici.File as any;
	globalThis.FileList = undici.FileList as any;
}

const app = { appName: "my-app", serverId: null, buildServerId: null } as any;
const codePath = path.join(APPLICATIONS_PATH, app.appName, "code");
const previousFile = path.join(codePath, "previous.txt");

// AdmZip normalizes names on add, so write a placeholder and swap the raw bytes.
const zipWithRawEntry = (rawName: string) => {
	const placeholder = "x".repeat(rawName.length);
	const zip = new AdmZip();
	zip.addFile("package.json", Buffer.from('{"name":"a","version":"1.0.0"}'));
	zip.addFile(placeholder, Buffer.from("data"));
	const buf = Buffer.from(
		Buffer.from(zip.toBuffer())
			.toString("binary")
			.split(placeholder)
			.join(rawName),
		"binary",
	);
	return new File([buf as unknown as ArrayBuffer], "app.zip");
};

describe("unzipDrop validates the ZIP before replacing the code", () => {
	beforeEach(async () => {
		await fs.rm(TMP, { recursive: true, force: true });
		await fs.mkdir(codePath, { recursive: true });
		await fs.writeFile(previousFile, "previous deploy");
	});
	afterEach(async () => {
		await fs.rm(TMP, { recursive: true, force: true });
	});

	it("keeps the previous code when an entry escapes the output directory", async () => {
		await expect(
			unzipDrop(zipWithRawEntry("../../other/code/x.txt"), app),
		).rejects.toThrow(/resolved path escapes output directory/);

		expect(await fs.readFile(previousFile, "utf8")).toBe("previous deploy");
	});

	it("keeps the previous code when the ZIP holds a symlink entry", async () => {
		const zipBuffer = await fs.readFile(
			path.join(__dirname, "./zips/payload/symlink-entry.zip"),
		);
		const file = new File([zipBuffer as any], "app.zip");

		await expect(unzipDrop(file, app)).rejects.toThrow(
			/Dangerous node entries are not allowed/,
		);

		expect(await fs.readFile(previousFile, "utf8")).toBe("previous deploy");
	});

	it("keeps the previous code and reports the bad name for unsupported characters", async () => {
		const error = await unzipDrop(zipWithRawEntry("bad\u0007name.txt"), app)
			.then(() => null)
			.catch((err: Error) => err);

		expect(error?.message).toMatch(/Unsupported character in file name/);
		expect(error?.message).not.toMatch(/Path traversal/);
		expect(await fs.readFile(previousFile, "utf8")).toBe("previous deploy");
	});

	it("keeps the previous code and reports a path that is too long", async () => {
		const error = await unzipDrop(
			zipWithRawEntry(`${"a".repeat(600)}.txt`),
			app,
		)
			.then(() => null)
			.catch((err: Error) => err);

		expect(error?.message).toMatch(/File path is too long/);
		expect(error?.message).not.toMatch(/Unsupported character/);
		expect(await fs.readFile(previousFile, "utf8")).toBe("previous deploy");
	});

	it("extracts entries that use backslash separators", async () => {
		await unzipDrop(zipWithRawEntry("dir\\file.txt"), app);

		expect(
			await fs.readFile(path.join(codePath, "dir", "file.txt"), "utf8"),
		).toBe("data");
	});

	it("rejects backslash entries that escape the output directory", async () => {
		await expect(
			unzipDrop(zipWithRawEntry("..\\..\\other\\x.txt"), app),
		).rejects.toThrow(/resolved path escapes output directory/);

		expect(await fs.readFile(previousFile, "utf8")).toBe("previous deploy");
	});

	it("extracts files with non-ASCII and punctuation in their names", async () => {
		const names = [
			"café.txt",
			"tài-liệu/ghi chú.md",
			"docs/日本語.txt",
			"notes #1 & more.txt",
			"it's.txt",
		];
		const zip = new AdmZip();
		for (const name of names) {
			zip.addFile(name, Buffer.from(name));
		}
		const file = new File(
			[zip.toBuffer() as unknown as ArrayBuffer],
			"app.zip",
		);

		await unzipDrop(file, app);

		for (const name of names) {
			expect(await fs.readFile(path.join(codePath, name), "utf8")).toBe(name);
		}
		await expect(fs.access(previousFile)).rejects.toThrow();
	});
});
