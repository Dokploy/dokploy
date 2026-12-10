// Logs in through the Go server like a user would, then checks that Go and Node agree.
// Needs Node + Go running and an existing user:
//   E2E_EMAIL=... E2E_PASSWORD=... node e2e/smoke.cjs
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";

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

	const getJson = (url, headers) =>
		page.evaluate(
			([url, headers]) => fetch(url, { headers }).then((r) => r.json()),
			[url, headers],
		);

	const node = await getJson("/api/trpc/user.get");
	const go = await getJson("/api/v2/user");
	assert.deepEqual(go, node.result.data.json);
	console.log("ok   user.get: Go matches Node with the session cookie");

	const created = await page.evaluate((organizationId) =>
		fetch("/api/trpc/user.createApiKey", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ json: { name: "e2e", metadata: { organizationId } } }),
		}).then((r) => r.json()),
	go.organizationId);
	const key = created.result.data.json.key;

	const api = await browser.newContext();
	const withKey = { headers: { "x-api-key": key } };
	const nodeByKey = await (await api.request.get(`${BASE}/api/trpc/user.get`, withKey)).json();
	const goByKey = await (await api.request.get(`${BASE}/api/v2/user`, withKey)).json();
	assert.deepEqual(goByKey, nodeByKey.result.data.json);
	console.log("ok   user.get: Go matches Node with an API key");

	assert.equal((await api.request.get(`${BASE}/api/v2/user`)).status(), 401);
	assert.equal((await api.request.get(`${BASE}/api/v2/user`, { headers: { "x-api-key": "nope" } })).status(), 401);
	assert.equal((await api.request.get(`${BASE}/api/internal/session`)).status(), 404);
	console.log("ok   anonymous and bad keys get 401, internal routes 404");

	await browser.close();
}

main().catch((error) => {
	console.error("FAIL", error);
	process.exit(1);
});
