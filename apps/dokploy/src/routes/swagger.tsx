import { ClientOnly, createFileRoute, redirect } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "~/utils/api";
import "swagger-ui-react/swagger-ui.css";

const SwaggerUI = lazy(() => import("swagger-ui-react"));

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
		<div className="h-screen bg-white">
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
	);
}
