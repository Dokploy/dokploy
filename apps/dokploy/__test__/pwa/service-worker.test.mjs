import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const source = await fs.readFile(new URL("../../public/sw.js", import.meta.url), "utf8");
const origin = "https://dokploy.example.test";
const asset = origin + "/assets/index-BF1x2y3z.js";
const cacheName = "dokploy-shell-v2";
const headers = {
	"cache-control": "public, max-age=31536000, immutable",
	"content-type": "text/javascript; charset=utf-8",
};

function request(url = asset, { destination = "script", ...init } = {}) {
	const req = new Request(url, { credentials: "include", ...init });
	Object.defineProperty(req, "destination", { value: destination });
	return req;
}

function response(url = asset, { body = "const fixture = true;", status = 200, responseHeaders = headers, redirected = false } = {}) {
	const res = new Response(body, { status, headers: responseHeaders });
	// Node-created Responses do not carry the browser's network URL/type.
	// Decorate the fixture with the network metadata exposed to a service worker.
	Object.defineProperties(res, {
		url: { value: url },
		type: { value: "basic" },
		redirected: { value: redirected },
		clone: { value: () => response(url, { body, status, responseHeaders, redirected }) },
	});
	return res;
}

function harness({ network = (req) => response(req.url), failOpen = false, failRead = false, failWrite = false, failKeys = false, keys = [cacheName, "dokploy-shell-v1", "other-app-cache"] } = {}) {
	const listeners = new Map();
	const entries = new Map();
	const writes = [];
	const requests = [];
	const removed = [];
	let forcedActivation = 0;
	let claimed = 0;
	let installs = 0;
	const cache = {
		async match(req) {
			if (failRead) throw new Error("storage read failed");
			return entries.get(typeof req === "string" ? req : req.url);
		},
		async put(req, res) {
			if (failWrite) throw new Error("QuotaExceededError");
			const key = typeof req === "string" ? req : req.url;
			writes.push(key);
			entries.set(key, res);
		},
	};
	const ctx = {
		self: {
			location: { origin },
			addEventListener(type, cb) { listeners.set(type, cb); },
			skipWaiting() { forcedActivation++; },
			clients: { claim() { claimed++; } },
		},
		caches: {
			async open() {
				if (failOpen) throw new Error("storage disabled");
				return cache;
			},
			async keys() {
				if (failKeys) throw new Error("storage disabled");
				return keys;
			},
			async delete(key) { removed.push(key); return true; },
		},
		fetch: async (req) => {
			requests.push(req);
			if (typeof req === "string") return network(new Request(new URL(req, origin)));
			return network(req);
		},
		Request, Response, URL, console,
	};
	vm.runInNewContext(source, ctx, { filename: "sw.js" });
	return {
		writes, requests, entries, removed,
		async lifecycle(type) {
			let done;
			if (type === "install" && listeners.has("install")) installs++;
			listeners.get(type)?.({ waitUntil(promise) { done = promise; } });
			await done;
		},
		fetch(req) {
			let result;
			listeners.get("fetch")?.({ request: req, respondWith(promise) { result = promise; } });
			return result;
		},
		state() { return { forcedActivation, claimed, installs }; },
	};
}

test("does not precache SSR or force activation and leaves unrelated caches intact", async () => {
	const h = harness();
	await h.lifecycle("install");
	await h.lifecycle("activate");
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.requests, []);
	assert.deepEqual(h.removed, ["dokploy-shell-v1"]);
	assert.deepEqual(h.state(), { forcedActivation: 0, claimed: 0, installs: 0 });
});

test("activation remains successful when Cache Storage is disabled", async () => {
	const h = harness({ failKeys: true });
	await h.lifecycle("activate");
});

test("versioned public script is fetched anonymously and subsequently served from cache", async () => {
	const h = harness();
	assert.equal((await h.fetch(request())).status, 200);
	assert.equal(h.requests[0].credentials, "omit");
	assert.deepEqual(h.writes, [asset]);
	assert.equal((await h.fetch(request())).status, 200);
	assert.equal(h.requests.length, 1);
});

for (const [name, req] of [
	["SSR document", request(origin + "/", { destination: "document" })],
	["authenticated navigation with image suffix", request(origin + "/dashboard/private.png", { destination: "document" })],
	["API", request(origin + "/api/private.js")],
	["tRPC", request(origin + "/api/trpc/private.js")],
	["terminal resources", request(origin + "/terminal/session.js")],
	["unversioned public icon", request(origin + "/icon.svg", { destination: "image" })],
	["unversioned assets path", request(origin + "/assets/index.js")],
	["cross-origin resource", request("https://other.example.test/assets/index-BF1x2y3z.js")],
	["query string", request(asset + "?session=fixture")],
	["authorized request", request(asset, { headers: { authorization: "Bearer fixture" } })],
	["range request", request(asset, { headers: { range: "bytes=0-9" } })],
	["forced refresh", request(asset, { cache: "reload" })],
	["mutation", request(asset, { method: "POST" })],
]) {
	test("does not intercept " + name, () => {
		const h = harness();
		assert.equal(h.fetch(req), undefined);
		assert.deepEqual(h.writes, []);
	});
}

for (const [name, opts] of [
	["no-store response", { responseHeaders: { ...headers, "cache-control": "public, max-age=31536000, immutable, no-store" } }],
	["private response", { responseHeaders: { ...headers, "cache-control": "private, max-age=3600, immutable" } }],
	["non-immutable response", { responseHeaders: { ...headers, "cache-control": "public, max-age=0, must-revalidate" } }],
	["cookie-varying response", { responseHeaders: { ...headers, vary: "Cookie" } }],
	["SSR HTML fallback", { responseHeaders: { ...headers, "content-type": "text/html" } }],
	["redirect", { redirected: true }],
	["partial content", { status: 206 }],
]) {
	test("does not cache " + name, async () => {
		const h = harness({ network: (req) => response(req.url, opts) });
		const res = await h.fetch(request());
		assert.ok(res);
		assert.deepEqual(h.writes, []);
	});
}

for (const storageFailure of ["failOpen", "failRead", "failWrite"]) {
	test("returns network response despite " + storageFailure, async () => {
		const h = harness({ [storageFailure]: true });
		const res = await h.fetch(request());
		assert.equal(res.status, 200);
		assert.equal(await res.text(), "const fixture = true;");
	});
}

test("does not disguise an uncached network failure as an empty successful asset", async () => {
	const h = harness({ network: () => { throw new Error("offline"); } });
	await assert.rejects(h.fetch(request()), /offline/);
});
