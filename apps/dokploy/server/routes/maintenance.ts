import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Built-in maintenance page.
 *
 * A domain with maintenance mode enabled points its Traefik router here instead
 * of at the application, so visitors keep the domain and its certificate and get
 * a 503 while the container keeps running.
 *
 * Keep it self-contained: no external CSS, fonts or images, because it is served
 * on the application's own domain and must not depend on anything else being up.
 */
const PAGE = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<meta name="robots" content="noindex" />
		<title>Temporarily unavailable</title>
		<style>
			:root { color-scheme: light dark; }
			* { box-sizing: border-box; }
			body {
				margin: 0;
				min-height: 100vh;
				display: flex;
				align-items: center;
				justify-content: center;
				padding: 24px;
				font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
				background: #f6f7f9;
				color: #111827;
			}
			main { max-width: 34rem; text-align: center; }
			.code {
				font-size: 0.875rem;
				letter-spacing: 0.12em;
				text-transform: uppercase;
				color: #6b7280;
			}
			h1 { font-size: 1.5rem; margin: 0.75rem 0 0.5rem; }
			p { margin: 0; line-height: 1.6; color: #4b5563; }
			@media (prefers-color-scheme: dark) {
				body { background: #0b0f19; color: #f3f4f6; }
				.code { color: #9ca3af; }
				p { color: #cbd5e1; }
			}
		</style>
	</head>
	<body>
		<main>
			<div class="code">503 · Service unavailable</div>
			<h1>This site is temporarily unavailable</h1>
			<p>We are carrying out maintenance and will be back shortly. Please try again in a few minutes.</p>
		</main>
	</body>
</html>
`;

export default async function handler(
	_req: IncomingMessage,
	res: ServerResponse,
) {
	res.writeHead(503, {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"retry-after": "300",
	});
	res.end(PAGE);
}
