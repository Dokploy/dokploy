const SIGNATURE_PARAMS = ["sig", "exp"];

export const decodeMcpRequest = (value: string | null | undefined) => {
	if (!value) return null;
	try {
		const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
		const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
		const query = new TextDecoder().decode(bytes);
		return new URLSearchParams(query).has("client_id") ? query : null;
	} catch {
		return null;
	}
};

export const buildMcpResumeUrl = (value: string | null | undefined) => {
	const query = decodeMcpRequest(value);
	if (!query) return null;
	const params = new URLSearchParams(query);
	for (const name of [...params.keys()]) {
		if (SIGNATURE_PARAMS.includes(name) || name.startsWith("ba_")) {
			params.delete(name);
		}
	}
	return `/api/auth/oauth2/authorize?${params}`;
};

export const getMcpResumeUrl = () =>
	typeof window === "undefined"
		? null
		: buildMcpResumeUrl(new URLSearchParams(window.location.search).get("mcp"));

export const getPostLoginUrl = () => getMcpResumeUrl() ?? "/projects";
