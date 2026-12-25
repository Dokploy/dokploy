import type { EventEmitter } from "node:events";
import { Client } from "ssh2";

// ~2 min without replies before a silent host is treated as dead.
export const sshKeepalive = { keepaliveInterval: 15_000, keepaliveCountMax: 8 };

const IDLE_MS = 60_000;
// OpenSSH allows 10 sessions per connection by default (MaxSessions).
const MAX_CHANNELS = 8;

interface Server {
	serverId: string;
	ipAddress: string;
	port: number;
	username: string;
	sshKey: { privateKey: string } | null;
}

interface Connection {
	serverId: string;
	key: string;
	client: Client;
	ready: Promise<void>;
	channels: number;
	idleTimer?: NodeJS.Timeout;
}

// esbuild and Next.js each bundle their own copy of this module.
const globalForSsh = globalThis as unknown as { sshPool?: Set<Connection> };
globalForSsh.sshPool ??= new Set();
const pool = globalForSsh.sshPool;

const getConfig = (server: Server) => ({
	host: server.ipAddress,
	port: server.port,
	username: server.username,
	privateKey: server.sshKey?.privateKey,
	...sshKeepalive,
});

const connect = (server: Server, key: string) => {
	const client = new Client();
	const connection: Connection = {
		serverId: server.serverId,
		key,
		client,
		channels: 0,
		ready: new Promise((resolve, reject) => {
			client
				.once("ready", resolve)
				.on("error", (error) => {
					pool.delete(connection);
					client.end();
					reject(error);
				})
				.on("close", () => pool.delete(connection))
				.connect(getConfig(server));
		}),
	};
	pool.add(connection);
	// connect() throws on an unreadable key without emitting "error".
	connection.ready.catch(() => pool.delete(connection));
	return connection;
};

const release = (connection: Connection) => {
	connection.channels--;
	if (connection.channels > 0) return;
	if (!pool.has(connection)) {
		connection.client.end();
		return;
	}
	connection.idleTimer = setTimeout(() => {
		pool.delete(connection);
		connection.client.end();
	}, IDLE_MS);
};

/** Opens a channel on a shared connection, which is released when the channel closes. */
export const openSshChannel = async <T extends EventEmitter>(
	server: Server,
	open: (
		client: Client,
		callback: (error: Error | undefined, channel: T) => void,
	) => void,
): Promise<{ client: Client; channel: T }> => {
	const key = JSON.stringify(getConfig(server));
	const existing = [...pool].find(
		(c) =>
			c.serverId === server.serverId &&
			c.key === key &&
			c.channels < MAX_CHANNELS,
	);
	const connection = existing ?? connect(server, key);
	clearTimeout(connection.idleTimer);
	connection.channels++;

	try {
		await connection.ready;
		const channel = await new Promise<T>((resolve, reject) => {
			open(connection.client, (error, channel) =>
				error ? reject(error) : resolve(channel),
			);
		});
		channel.once("close", () => release(connection));
		return { client: connection.client, channel };
	} catch (error) {
		// Only these two errors guarantee the command never started: the server
		// refused the channel (low MaxSessions) or the socket was already closed.
		const neverStarted =
			error instanceof Error &&
			("reason" in error || error.message === "Not connected");
		if (neverStarted) pool.delete(connection);
		release(connection);
		if (existing && neverStarted) return openSshChannel(server, open);
		throw error;
	}
};

/** Stops reusing a server's connections; running commands are left to finish. */
export const retireSshConnections = (serverId: string) => {
	for (const connection of pool) {
		if (connection.serverId !== serverId) continue;
		pool.delete(connection);
		clearTimeout(connection.idleTimer);
		if (connection.channels === 0) connection.client.end();
	}
};
