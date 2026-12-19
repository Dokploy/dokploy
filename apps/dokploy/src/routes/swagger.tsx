import {
	ClientOnly,
	createFileRoute,
	Link,
	redirect,
} from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "~/utils/api";

// The stylesheet loads with the component: a top-level import would ship it on every page, since the route tree imports this file eagerly.
const SwaggerUI = lazy(() =>
	Promise.all([
		import("swagger-ui-react"),
		import("swagger-ui-react/swagger-ui.css"),
	]).then(([module]) => module),
);

export const Route = createFileRoute("/swagger")({
	beforeLoad: async ({ context }) => {
		const session = await context.trpc.user.session.fetch().catch(() => null);
		if (!session) {
			throw redirect({ to: "/" });
		}
		const permissions = await context.trpc.user.getPermissions
			.fetch()
			.catch(() => null);
		if (!permissions?.api.read) {
			throw redirect({ to: "/" });
		}
	},
	component: Swagger,
});

function Swagger() {
	const { data } = api.settings.getOpenApiDocument.useQuery();
	const [spec, setSpec] = useState({});

	useEffect(() => {
		if (data) {
			const protocolAndHost = `${window.location.protocol}//${window.location.host}/api`;
			// Force OpenAPI 3.0 so Swagger UI uses the 3.0 parser (avoids ApiDOM 3.1 refract bug)
			const newSpec = {
				...data,
				openapi: "3.0.3",
				servers: [{ url: protocolAndHost }],
				externalDocs: {
					url: `${protocolAndHost}/trpc/settings.getOpenApiDocument`,
				},
			};
			// Remove 3.1-only fields that could confuse the 3.0 parser
			if ("jsonSchemaDialect" in newSpec) {
				delete (newSpec as Record<string, unknown>).jsonSchemaDialect;
			}
			setSpec(newSpec);
		}
	}, [data]);

	return (
		<div className="min-h-screen bg-background text-foreground">
			<header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-border bg-background px-5">
				<Link
					to="/"
					className="flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
				>
					<ArrowLeft className="size-3.5" />
					Dokploy
				</Link>
				<span className="text-muted-foreground/40">/</span>
				<span className="text-[13px] font-medium">API reference</span>
			</header>
			<div className="swagger-page mx-auto max-w-6xl px-2 pb-10">
				<ClientOnly>
					<Suspense fallback={null}>
						<SwaggerUI
							spec={spec}
							persistAuthorization={true}
							plugins={[
								{
									statePlugins: {
										auth: {
											wrapActions: {
												authorize: (ori: any) => (args: any) => {
													const result = ori(args);
													const apiKey = args?.apiKey?.value;
													if (apiKey) {
														localStorage.setItem("swagger_api_key", apiKey);
													}
													return result;
												},
												logout: (ori: any) => (args: any) => {
													const result = ori(args);
													localStorage.removeItem("swagger_api_key");
													return result;
												},
											},
										},
									},
								},
							]}
							requestInterceptor={(request: any) => {
								const apiKey = localStorage.getItem("swagger_api_key");
								if (apiKey) {
									request.headers = request.headers || {};
									request.headers["x-api-key"] = apiKey;
								}
								return request;
							}}
						/>
					</Suspense>
				</ClientOnly>
			</div>
		</div>
	);
}
