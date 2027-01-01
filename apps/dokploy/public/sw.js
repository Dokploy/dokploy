/**
 * Dokploy PWA: cache only immutable, public Vite build assets.
 * Authentication, navigation/SSR, API and operational requests stay network-only.
 */
const CACHE_PREFIX = "dokploy-shell-";
const CACHE_NAME = CACHE_PREFIX + "v2";
const ASSET_PATH = /^\/assets\/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|png|svg|ico|webp|avif|jpe?g|gif|woff2?|ttf|otf)$/;
const ASSET_DESTINATIONS = new Set(["script", "style", "image", "font"]);

function isPublicBuildRequest(request, url) {
	return (
		request.method === "GET" &&
		url.origin === self.location.origin &&
		url.search === "" &&
		ASSET_PATH.test(url.pathname) &&
		ASSET_DESTINATIONS.has(request.destination) &&
		request.mode !== "navigate" &&
		request.cache !== "no-store" &&
		request.cache !== "no-cache" &&
		request.cache !== "reload" &&
		!request.integrity &&
		!request.headers.has("authorization") &&
		!request.headers.has("range")
	);
}

function isImmutablePublicResponse(response, request) {
	const directives = (response.headers.get("cache-control") || "")
		.toLowerCase()
		.split(",")
		.map((directive) => directive.trim());
	const contentType = (response.headers.get("content-type") || "")
		.split(";")[0]
		.trim()
		.toLowerCase();
	const correctType =
		(request.destination === "script" &&
			["text/javascript", "application/javascript"].includes(contentType)) ||
		(request.destination === "style" && contentType === "text/css") ||
		(request.destination === "image" && contentType.startsWith("image/")) ||
		(request.destination === "font" &&
			(contentType.startsWith("font/") ||
				["application/font-woff", "application/font-woff2"].includes(contentType)));

	const maxAges = directives.filter((directive) =>
		directive.startsWith("max-age="),
	);

	return (
		response.status === 200 &&
		response.type === "basic" &&
		!response.redirected &&
		response.url === request.url &&
		correctType &&
		directives.includes("public") &&
		directives.includes("immutable") &&
		maxAges.length > 0 &&
		maxAges.every((directive) => /^max-age=[1-9]\d*$/.test(directive)) &&
		!directives.some((directive) => /^(?:private|no-store|no-cache)(?:=|$)/.test(directive)) &&
		!response.headers.has("vary") &&
		!response.headers.has("set-cookie")
	);
}

async function assetFirst(request) {
	// Never attach session cookies to a request that could populate Cache Storage.
	// Preserve the original URL and mode; evaluate MIME against its original destination.
	const publicRequest = new Request(request, { credentials: "omit" });
	let cache;
	try {
		cache = await caches.open(CACHE_NAME);
		const cached = await cache.match(publicRequest);
		if (cached) {
			if (isImmutablePublicResponse(cached, request)) return cached;
			// Drop entries that no longer satisfy the policy so they cannot
			// linger or be served after a later validation change.
			try {
				await cache.delete(publicRequest);
			} catch {
				// Eviction failures are non-blocking.
			}
		}
	} catch {
		// Browser storage is optional; the dashboard must still work online.
	}

	// Network failure stays a network failure. Do not synthesize a JS/CSS response.
	const response = await fetch(publicRequest);
	if (cache && isImmutablePublicResponse(response, request)) {
		try {
			await cache.put(publicRequest, response.clone());
		} catch {
			// Quota/Cache Storage failures must not discard a valid response.
		}
	}
	return response;
}

// Natural lifecycle: no precached SSR documents, no forced skipWaiting(),
// and no clients.claim() while existing tabs may be running deployments.
self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			try {
				const keys = await caches.keys();
				await Promise.allSettled(
					keys
						.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
						.map((key) => caches.delete(key)),
				);
			} catch {
				// Do not prevent activation when storage is disabled.
			}
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const url = new URL(request.url);
	if (isPublicBuildRequest(request, url)) {
		event.respondWith(assetFirst(request));
	}
	// Every other request is handled normally by the browser.
});
