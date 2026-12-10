// Logs in through the Go server like a user would, then checks that Go and Node agree.
// Needs Node + Go running and an existing user:
//   E2E_EMAIL=... E2E_PASSWORD=... node e2e/smoke.cjs
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

// tRPC procedure served by Node -> the same thing served by Go.
const PAIRS = [
	["user.get", "/api/v2/user"],
	["user.session", "/api/v2/user/session"],
	["user.hasPassword", "/api/v2/user/has-password"],
	["organization.all", "/api/v2/organizations"],
	["organization.active", "/api/v2/organizations/active"],
	["settings.isCloud", "/api/v2/settings/is-cloud"],
	["user.getPermissions", "/api/v2/user/permissions"],
	["sshKey.all", "/api/v2/ssh-keys"],
	["sshKey.allForApps", "/api/v2/ssh-keys/for-apps"],
	["registry.all", "/api/v2/registries"],
];

// Node returns a user's API keys in whatever order Postgres does, and every API key request
// rewrites the key's row, so compare them as a set.
const sortKeys = (body) => {
	body?.user?.apiKeys?.sort((a, b) => a.id.localeCompare(b.id));
	return body;
};

async function compareAll(request, label, headers) {
	for (const [procedure, path] of PAIRS) {
		const nodeRes = await request.get(`${BASE}/api/trpc/${procedure}`, {
			headers,
		});
		const goRes = await request.get(`${BASE}${path}`, { headers });
		const node = await nodeRes.json();
		const go = sortKeys(await goRes.json());
		sortKeys(node.result?.data.json);
		const message = `${procedure} with ${label}\nnode ${nodeRes.status()}: ${JSON.stringify(node)}\ngo ${goRes.status()}: ${JSON.stringify(go)}`;
		assert.equal(goRes.status(), nodeRes.status(), message);
		if (node.error) assert.equal(go.detail, node.error.json.message, message);
		else assert.deepEqual(go, node.result.data.json, message);
		console.log(`ok   ${procedure} matches ${path} (${label})`);
	}
}

async function main() {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	page.setDefaultTimeout(90_000);

	// Before hydration the form would submit as plain HTML and reload the page.
	await page.goto(BASE, { waitUntil: "networkidle" });
	await page.getByLabel("Email").fill(process.env.E2E_EMAIL);
	await page.getByLabel("Password").fill(process.env.E2E_PASSWORD);
	await page.getByRole("button", { name: "Login" }).click();
	await page.waitForURL("**/dashboard/**");
	console.log("ok   login through Go lands on", new URL(page.url()).pathname);

	// page.request shares the browser's cookies.
	await compareAll(page.request, "session cookie");

	const me = await (await page.request.get(`${BASE}/api/v2/user`)).json();
	const created = await page.request.post(
		`${BASE}/api/trpc/user.createApiKey`,
		{
			// better-auth limits each key to 10 requests a day by default, fewer than the test makes.
			data: {
				json: {
					name: "e2e",
					rateLimitEnabled: false,
					metadata: { organizationId: me.organizationId },
				},
			},
		},
	);
	const api = (await browser.newContext()).request;
	if (created.ok()) {
		const key = (await created.json()).result.data.json.key;
		await compareAll(api, "API key", { "x-api-key": key });
	} else {
		console.log("skip API key checks: this user may not create API keys");
	}

	assert.equal((await api.get(`${BASE}/api/v2/user`)).status(), 401);
	assert.equal(
		(
			await api.get(`${BASE}/api/v2/user`, { headers: { "x-api-key": "nope" } })
		).status(),
		401,
	);
	assert.equal((await api.get(`${BASE}/api/v2/user/session`)).status(), 204);
	assert.equal((await api.get(`${BASE}/api/internal/session`)).status(), 404);
	console.log(
		"ok   anonymous: 401 on protected routes, 204 on user/session, 404 on internal routes",
	);

	await browser.close();
}

main().catch((error) => {
	console.error("FAIL", error);
	process.exit(1);
});
