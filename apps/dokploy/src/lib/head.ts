import type { DocumentProps } from "./endpoints";

interface MatchWithData {
	loaderData?: unknown;
}

/** "<title> | <app name>", the app name being the whitelabel one when set. */
export const pageTitle = (matches: MatchWithData[], title: string) => {
	const root = matches[0]?.loaderData as DocumentProps | undefined;
	return { meta: [{ title: `${title} | ${root?.appName || "Dokploy"}` }] };
};
