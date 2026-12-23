import { exec, execFile } from "node:child_process";
import util from "node:util";
import { findServerById } from "@dokploy/server/services/server";
import type { ClientChannel, SFTPWrapper } from "ssh2";
import { ExecError } from "./ExecError";
import { openSshChannel } from "./sshPool";

export class WriteFileRemoteError extends Error {
	constructor(
		message: string,
		public readonly context: {
			remotePath: string;
			serverId: string;
			originalError: Error;
		},
	) {
		super(message);
		this.name = "WriteFileRemoteError";
	}
}

// Re-export ExecError for easier imports
export { ExecError } from "./ExecError";

const execAsyncBase = util.promisify(exec);

// Node embeds the full command in error.message; it may carry secrets.
const withoutCommand = (message: string, command: string) =>
	message.split(command).join("[command omitted]");

export const execAsync = async (
	command: string,
	options?: {
		cwd?: string;
		env?: NodeJS.ProcessEnv;
		shell?: string;
		maxBuffer?: number;
	},
): Promise<{ stdout: string; stderr: string }> => {
	try {
		const result = await execAsyncBase(command, options);
		return {
			stdout: result.stdout.toString(),
			stderr: result.stderr.toString(),
		};
	} catch (error) {
		if (error instanceof Error) {
			// @ts-expect-error - exec error has these properties
			const exitCode = error.code;
			// @ts-expect-error
			const stdout = error.stdout?.toString() || "";
			// @ts-expect-error
			const stderr = error.stderr?.toString() || "";

			throw new ExecError(
				`Command execution failed: ${withoutCommand(error.message, command)}`,
				{
					command,
					stdout,
					stderr,
					exitCode,
					originalError: error,
				},
			);
		}
		throw error;
	}
};

interface ExecOptions {
	cwd?: string;
	env?: NodeJS.ProcessEnv;
}

export const execAsyncStream = (
	command: string,
	onData?: (data: string) => void,
	options: ExecOptions = {},
): Promise<{ stdout: string; stderr: string }> => {
	return new Promise((resolve, reject) => {
		let stdoutComplete = "";
		let stderrComplete = "";

		const childProcess = exec(command, options, (error) => {
			if (error) {
				reject(
					new ExecError(
						`Command execution failed: ${withoutCommand(error.message, command)}`,
						{
							command,
							stdout: stdoutComplete,
							stderr: stderrComplete,
							exitCode: error.code,
							originalError: error,
						},
					),
				);
				return;
			}
			resolve({ stdout: stdoutComplete, stderr: stderrComplete });
		});

		childProcess.stdout?.on("data", (data: Buffer | string) => {
			const stringData = data.toString();
			stdoutComplete += stringData;
			if (onData) {
				onData(stringData);
			}
		});

		childProcess.stderr?.on("data", (data: Buffer | string) => {
			const stringData = data.toString();
			stderrComplete += stringData;
			if (onData) {
				onData(stringData);
			}
		});

		childProcess.on("error", (error) => {
			console.log(error);
			reject(
				new ExecError(`Command execution error: ${error.message}`, {
					command,
					stdout: stdoutComplete,
					stderr: stderrComplete,
					originalError: error,
				}),
			);
		});
	});
};

export const execFileAsync = async (
	command: string,
	args: string[],
	options: { input?: string; timeoutMs?: number; maxBuffer?: number } = {},
): Promise<{ stdout: string; stderr: string }> => {
	const execOptions = {
		...(options.timeoutMs !== undefined && { timeout: options.timeoutMs }),
		...(options.maxBuffer !== undefined && { maxBuffer: options.maxBuffer }),
	};
	const child = Object.keys(execOptions).length
		? execFile(command, args, execOptions)
		: execFile(command, args);

	return new Promise((resolve, reject) => {
		let stdout = "";
		let stderr = "";

		child.stdout?.on("data", (data) => {
			stdout += data.toString();
		});

		child.stderr?.on("data", (data) => {
			stderr += data.toString();
		});

		child.on("close", (code) => {
			if (
				options.maxBuffer !== undefined &&
				Math.max(Buffer.byteLength(stdout), Buffer.byteLength(stderr)) >
					options.maxBuffer
			) {
				reject(new Error(`Output exceeded ${options.maxBuffer} bytes`));
			} else if (child.killed && options.timeoutMs !== undefined) {
				reject(new Error(`Command timed out after ${options.timeoutMs} ms`));
			} else if (code === 0) {
				resolve({ stdout, stderr });
			} else {
				reject(
					new Error(`Command failed with code ${code}. Stderr: ${stderr}`),
				);
			}
		});

		child.on("error", reject);

		if (options.input !== undefined && child.stdin) {
			child.stdin.on("error", reject);
			child.stdin.end(options.input);
		}
	});
};

export const execAsyncRemote = async (
	serverId: string | null,
	command: string,
	onData?: (data: string) => void,
	input?: string,
): Promise<{ stdout: string; stderr: string }> => {
	if (!serverId) return { stdout: "", stderr: "" };
	const server = await findServerById(serverId);
	if (!server.sshKeyId) throw new Error("No SSH key available for this server");

	const toExecError = (err: Error & { level?: string }) => {
		if (err.level === "client-authentication") {
			const friendlyMessage = [
				"",
				"❌ Couldn't connect to your server — the SSH key was not accepted.",
				"",
				"This usually means the key doesn't match what's on the server, or the key format is invalid.",
				"",
				`Technical details: Error: ${err.message} ${err.level}`,
				"",
				"💡 Hints:",
				"  • Check that the SSH key you added in Dokploy is the same one installed on the server (e.g. in ~/.ssh/authorized_keys).",
				"  • Try generating a new SSH key in Dokploy and add only the public key to the server, then try again.",
				"  • Make sure to follow the instructions on the Setup Server Button on the SSH Keys tab and then click on deployments tab and check the logs for more details.",
			].join("\n");
			onData?.(friendlyMessage);
			return new ExecError(
				`Authentication failed: Invalid SSH private key. ${friendlyMessage}`,
				{ command, serverId, originalError: err },
			);
		}
		const errorMsg = `SSH connection error: ${err.message}`;
		onData?.(errorMsg);
		return new ExecError(errorMsg, { command, serverId, originalError: err });
	};

	const { client, channel } = await openSshChannel<ClientChannel>(
		server,
		(client, done) => client.exec(command, done),
	).catch((err) => {
		throw toExecError(err);
	});

	return new Promise((resolve, reject) => {
		let stdout = "";
		let stderr = "";
		const onConnectionError = (err: Error) => reject(toExecError(err));
		client.once("error", onConnectionError);

		channel
			.on("close", (code: number) => {
				client.off("error", onConnectionError);
				if (code === 0) {
					resolve({ stdout, stderr });
				} else {
					reject(
						new ExecError(`Remote command failed with exit code ${code}`, {
							command,
							stdout,
							stderr,
							exitCode: code,
							serverId,
						}),
					);
				}
			})
			.on("data", (data: Buffer) => {
				stdout += data.toString();
				onData?.(data.toString());
			})
			.stderr.on("data", (data: Buffer) => {
				stderr += data.toString();
				onData?.(data.toString());
			});
		if (input !== undefined) {
			channel.on("error", (error: Error) => {
				channel.close();
				reject(error);
			});
			channel.end(input);
		}
	});
};

export const writeFileRemote = async (
	serverId: string,
	remotePath: string,
	content: string,
): Promise<void> => {
	const server = await findServerById(serverId);
	if (!server.sshKeyId) throw new Error("No SSH key available for this server");

	const toWriteError = (message: string, originalError: Error) =>
		new WriteFileRemoteError(`${message}: ${originalError.message}`, {
			remotePath,
			serverId,
			originalError,
		});

	const { client, channel: sftp } = await openSshChannel<SFTPWrapper>(
		server,
		(client, done) => client.sftp(done),
	).catch((err) => {
		throw toWriteError("SSH connection error", err);
	});

	return new Promise((resolve, reject) => {
		const onConnectionError = (err: Error) =>
			reject(toWriteError("SSH connection error", err));
		client.once("error", onConnectionError);

		sftp.writeFile(remotePath, content, (err) => {
			client.off("error", onConnectionError);
			sftp.end();
			if (err) {
				reject(toWriteError(`Failed to write remote file ${remotePath}`, err));
			} else {
				resolve();
			}
		});
	});
};

export const sleep = (ms: number) => {
	return new Promise((resolve) => setTimeout(resolve, ms));
};
