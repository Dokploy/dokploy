import { createIsomorphicFn } from "@tanstack/react-start";
import { DOCUMENT_PROPS_ENDPOINT } from "./endpoints";

export interface DocumentProps {
	appName: string | null;
	appDescription: string | null;
	ogImageUrl: string | null;
	faviconHref: string | null;
	faviconLightHref: string | null;
	customCss: string | null;
	baseUrl: string;
}

const HOP_BY_HOP = new Set([
	"connection",
	"content-length",
	"host",
	"keep-alive",
	"transfer-encoding",
	"upgrade",
]);

/**
 * fetch() against the API server. During SSR it goes over loopback with the
 * browser's headers (cookies included) and relays any Set-Cookie back.
 */
export const apiFetch = createIsomorphicFn()
	.server(async (path: string, init?: RequestInit): Promise<Response> => {
		const { getRequest, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const request = getRequest();
		const headers = new Headers();
		request.headers.forEach((value, key) => {
			if (!HOP_BY_HOP.has(key)) headers.set(key, value);
		});
		new Headers(init?.headers).forEach((value, key) => {
			headers.set(key, value);
		});
		headers.set("x-forwarded-host", new URL(request.url).host);
		const apiUrl =
			process.env.DOKPLOY_API_URL ??
			`http://127.0.0.1:${process.env.PORT ?? 3000}`;
		const response = await fetch(`${apiUrl}${path}`, { ...init, headers });
		const cookies = response.headers.getSetCookie();
		if (cookies.length > 0) setResponseHeader("set-cookie", cookies);
		return response;
	})
	.client((path: string, init?: RequestInit) =>
		fetch(path, { credentials: "same-origin", ...init }),
	);

/** What Next's _document.getInitialProps computed: the whitelabel branding. */
export const fetchDocumentProps = async () => {
	const response = await apiFetch(DOCUMENT_PROPS_ENDPOINT);
	if (!response.ok) {
		throw new Error(`${DOCUMENT_PROPS_ENDPOINT} failed: ${response.status}`);
	}
	return (await response.json()) as DocumentProps;
};
