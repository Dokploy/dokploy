import "@/lib/patch-dom-for-translation";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import NextTopLoader from "nextjs-toploader";
import type { ReactNode } from "react";
import { SearchCommand } from "@/components/dashboard/search-command";
import { Analytics } from "@/components/shared/analytics";
import { SensitiveActionDialog } from "@/components/shared/sensitive-action-dialog";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorPage from "@/pages/_error";
import { fetchDocumentProps } from "~/lib/api-fetch";
import type { DocumentProps } from "~/lib/endpoints";
import type { RouterContext } from "~/router";
import appCss from "../styles.css?url";

const DEFAULT_DESCRIPTION =
	"The Open Source alternative to Netlify, Vercel, Heroku.";

const Providers = ({ children }: { children: ReactNode }) => {
	return (
		<TooltipProvider>
			<ThemeProvider
				attribute="class"
				defaultTheme="system"
				enableSystem
				disableTransitionOnChange
			>
				<NextTopLoader color="hsl(var(--sidebar-ring))" />
				<Analytics />
				<Toaster richColors />
				<SearchCommand />
				<SensitiveActionDialog />
				{children}
			</ThemeProvider>
		</TooltipProvider>
	);
};

const RootDocument = ({ children }: { children: ReactNode }) => (
	<html lang="en" className="font-sans" suppressHydrationWarning>
		<head>
			<HeadContent />
		</head>
		<body className="flex h-full w-full flex-col font-sans">
			<Providers>{children}</Providers>
			<Scripts />
		</body>
	</html>
);

const documentHead = (props: DocumentProps | undefined) => {
	const title = props?.appName || "Dokploy";
	const description = props?.appDescription || DEFAULT_DESCRIPTION;
	let ogImage = props?.ogImageUrl || "/og.png";
	if (ogImage.startsWith("/") && props?.baseUrl) {
		ogImage = `${props.baseUrl}${ogImage}`;
	}
	const favicon = props?.faviconHref || "/icon.svg";

	return {
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:image", content: ogImage },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			...(props?.faviconLightHref
				? [
						{
							rel: "icon",
							href: favicon,
							media: "(prefers-color-scheme: dark)",
						},
						{
							rel: "icon",
							href: props.faviconLightHref,
							media: "(prefers-color-scheme: light)",
						},
					]
				: [{ rel: "icon", href: favicon }]),
		],
		styles: props?.customCss
			? [{ id: "whitelabeling-styles", children: props.customCss }]
			: [],
	};
};

export const Route = createRootRouteWithContext<RouterContext>()({
	loader: async () => {
		try {
			return await fetchDocumentProps();
		} catch {
			return undefined;
		}
	},
	// Like _document.getInitialProps: computed on the initial document request only.
	shouldReload: false,
	head: ({ loaderData }) => documentHead(loaderData),
	shellComponent: RootDocument,
	component: Outlet,
	notFoundComponent: () => <ErrorPage statusCode={404} />,
	errorComponent: () => <ErrorPage statusCode={500} />,
});
