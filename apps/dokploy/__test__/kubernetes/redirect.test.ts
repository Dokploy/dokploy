import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { getKubernetesClient } from "@dokploy/server/utils/kubernetes";
import { afterAll, beforeAll, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "dokploy-k8s-"));
let internalHits = 0;
const internal = http.createServer((_, res) => {
	internalHits++;
	res.end("{}");
});
let apiServer: https.Server;
let mode: "redirect" | "ok" = "ok";

const listen = (server: http.Server | https.Server) =>
	new Promise<number>((resolve) =>
		server.listen(0, "127.0.0.1", () =>
			resolve((server.address() as AddressInfo).port),
		),
	);

beforeAll(async () => {
	execFileSync(
		"openssl",
		[
			..."req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 1 -subj /CN=localhost -addext".split(
				" ",
			),
			"subjectAltName=DNS:localhost",
		],
		{ cwd: dir, stdio: "ignore" },
	);
	const internalPort = await listen(internal);
	apiServer = https.createServer(
		{
			key: readFileSync(path.join(dir, "key.pem")),
			cert: readFileSync(path.join(dir, "cert.pem")),
		},
		(_, res) => {
			if (mode === "redirect") {
				res.writeHead(302, { location: `http://127.0.0.1:${internalPort}/` });
				res.end();
				return;
			}
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ items: [] }));
		},
	);
	await listen(apiServer);
});

afterAll(() => {
	apiServer.closeAllConnections();
	apiServer.close();
	internal.close();
	rmSync(dir, { recursive: true });
});

const listPods = async () => {
	const { port } = apiServer.address() as AddressInfo;
	const { core } = await getKubernetesClient({
		apiServer: `https://localhost:${port}`,
		caData: readFileSync(path.join(dir, "cert.pem")).toString("base64"),
		token: "token",
	});
	return core.listNamespacedPod({ namespace: "default" });
};

it("talks to the configured API server", async () => {
	mode = "ok";
	await expect(listPods()).resolves.toMatchObject({ items: [] });
});

it("does not follow a redirect to another host", async () => {
	mode = "redirect";
	await expect(listPods()).rejects.toThrow();
	expect(internalHits).toBe(0);
});
