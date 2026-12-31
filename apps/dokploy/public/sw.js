/**
 * Dokploy PWA Service Worker
 *
 * Scope: application shell only (versioned static assets from Vite).
 * Never caches authenticated/dynamic content: API, tRPC, WebSocket,
 * terminal traffic, auth pages, or user secrets.
 *
 * Strategy:
 *  - Shell assets (JS/CSS/images/fonts): cache-first, dynamic cache.
 *  - Everything else: network-first, no caching.
 */

const CACHE_NAME = "dokploy-shell-v1";

// Assets que compõem o application shell e devem ser precacheados quando
// disponíveis. São atualizados a cada build pelo Vite (nomes com hash).
const SHELL_ASSETS = [
	"/",
	"/manifest.json",
	"/icon.svg",
	"/icons/icon-192.png",
	"/icons/icon-512.png",
];

// Prefixos que nunca devem ser cacheados (conteúdo dinâmico/autenticado).
const UNCACHED_PREFIXES = [
	"/api/",
	"/trpc/",
	"/_next/",
	"/socket.io/",
	"/terminal/",
	"/auth/",
	"/login",
	"/logout",
	"/register",
];

function isShellAsset(url) {
	// Extensões de assets estáticos servidos diretamente do build do Vite.
	return /\.(js|css|png|svg|ico|woff2?|ttf|otf)$/.test(url.pathname);
}

function isUncached(url) {
	return UNCACHED_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

async function cacheShellAssets() {
	const cache = await caches.open(CACHE_NAME);
	const cached = await cache.match("/");
	for (const asset of SHELL_ASSETS) {
		try {
			const response = await fetch(asset);
			if (response.ok) {
				await cache.put(asset, response);
			}
		} catch {
			// Falha silenciosa: o asset pode não existir ainda neste deploy.
		}
	}
}

async function shellFirst(request) {
	const url = new URL(request.url);
	if (!isShellAsset(url) || isUncached(url)) {
		return fetch(request);
	}

	const cache = await caches.open(CACHE_NAME);
	const cached = await cache.match(request);
	if (cached) {
		return cached;
	}

	try {
		const response = await fetch(request);
		if (response.ok) {
			await cache.put(request, response.clone());
		}
		return response;
	} catch {
		// Offline e não há cache: responder com vazio para não quebrar o shell.
		return new Response("", { status: 504, statusText: "Gateway Timeout" });
	}
}

async function networkFirst(request) {
	try {
		const response = await fetch(request);
		return response;
	} catch {
		// Offline e não há cache: não tentamos servir conteúdo dinâmico offline.
		return new Response("", { status: 504, statusText: "Gateway Timeout" });
	}
}

self.addEventListener("install", (event) => {
	event.waitUntil(cacheShellAssets());
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches.keys().then((keys) =>
			Promise.all(
				keys
					.filter((key) => key !== CACHE_NAME)
					.map((key) => caches.delete(key))
			)
		)
	);
	self.clients.claim();
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const url = new URL(request.url);

	// Apenas requisições GET e da mesma origem são elegíveis para cache.
	if (request.method !== "GET" || url.origin !== self.location.origin) {
		return;
	}

	if (isShellAsset(url)) {
		event.respondWith(shellFirst(request));
	} else {
		event.respondWith(networkFirst(request));
	}
});
