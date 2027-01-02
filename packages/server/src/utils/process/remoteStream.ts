import { spawn } from "node:child_process";
import { once } from "node:events";
import { findServerById } from "@dokploy/server/services/server";
import type { ClientChannel } from "ssh2";
import { openSshChannel } from "./sshPool";

export interface ProcessStream {
	stdin: NodeJS.WritableStream;
	stdout: NodeJS.ReadableStream;
	stderr: NodeJS.ReadableStream;
	exit: Promise<number>;
	close: () => void;
}

export const openProcessStream = async (
	serverId: string | null,
	command: string,
): Promise<ProcessStream> => {
	if (!serverId) {
		const child = spawn("sh", ["-c", command]);
		if (child.pid === undefined) {
			const [error] = await once(child, "error");
			throw error;
		}
		const exit = new Promise<number>((resolve, reject) => {
			child.once("error", reject);
			child.once("close", (code) => resolve(code ?? 1));
		});
		return {
			stdin: child.stdin,
			stdout: child.stdout,
			stderr: child.stderr,
			exit,
			close: () => child.kill(),
		};
	}

	const server = await findServerById(serverId);
	if (!server.sshKeyId) throw new Error("No SSH key available for this server");

	const { channel } = await openSshChannel<ClientChannel>(
		server,
		(client, done) => client.exec(command, done),
	);
	const exit = new Promise<number>((resolve) => {
		channel.once("close", (code?: number | null) => resolve(code ?? 1));
	});
	return {
		stdin: channel,
		stdout: channel,
		stderr: channel.stderr,
		exit,
		close: () => channel.close(),
	};
};

const collectOutput = (stream: NodeJS.ReadableStream) => {
	const chunks: string[] = [];
	stream.on("data", (chunk) => chunks.push(chunk.toString()));
	return () => chunks.join("").trim();
};

export const pipeBetweenServers = async ({
	source,
	target,
	onProgress,
}: {
	source: { serverId: string | null; command: string };
	target: { serverId: string | null; command: string };
	onProgress?: (bytes: number) => void;
}) => {
	const to = await openProcessStream(target.serverId, target.command);
	const targetError = collectOutput(to.stderr);
	to.stdout.resume();
	to.stdin.on("error", () => {});

	const from = await openProcessStream(source.serverId, source.command).catch(
		(error) => {
			to.exit.catch(() => {});
			to.stdin.end();
			to.close();
			throw error;
		},
	);
	const sourceError = collectOutput(from.stderr);
	let bytes = 0;
	from.stdout.on("data", (chunk: Buffer) => {
		bytes += chunk.length;
		onProgress?.(bytes);
	});
	from.stdout.on("error", () => {});
	from.stdout.pipe(to.stdin);

	const targetExit = to.exit.then((code) => {
		if (code !== 0) from.close();
		return code;
	});

	const [sourceCode, targetCode] = await Promise.all([from.exit, targetExit]);
	const failures = [
		sourceCode !== 0 &&
			`source exited with code ${sourceCode}: ${sourceError()}`,
		targetCode !== 0 &&
			`target exited with code ${targetCode}: ${targetError()}`,
	].filter(Boolean);
	if (failures.length > 0) {
		throw new Error(failures.join("\n"));
	}
	return bytes;
};
