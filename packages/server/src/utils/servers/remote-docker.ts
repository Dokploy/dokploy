import { Agent } from "node:http";
import type { Duplex } from "node:stream";
import { docker } from "@dokploy/server/constants";
import { findServerById } from "@dokploy/server/services/server";
import Dockerode from "dockerode";
import type { ClientChannel } from "ssh2";
import { openSshChannel } from "../process/sshPool";

export const getRemoteDocker = async (serverId?: string | null) => {
	if (!serverId) return docker;
	const server = await findServerById(serverId);
	if (!server.sshKeyId) {
		throw new Error("No SSH key available for this server");
	}

	// docker-modem's own ssh protocol opens a new SSH connection per request.
	const agent = new Agent();
	agent.createConnection = (_options, callback) => {
		openSshChannel<ClientChannel>(server, (client, done) =>
			client.exec("docker system dial-stdio", done),
		).then(
			({ channel }) => callback?.(null, channel),
			(error) => callback?.(error, undefined as unknown as Duplex),
		);
		return undefined;
	};

	return new Dockerode({
		host: "localhost",
		protocol: "http",
		// @ts-expect-error - missing from the types
		agent,
	});
};
