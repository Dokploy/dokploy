import { guardedFetch } from "@dokploy/server/services/logs-and-metrics/provider-fetch";

export function getProviderName(apiUrl: string) {
	if (apiUrl.includes("api.openai.com")) return "openai";
	if (apiUrl.includes("azure.com")) return "azure";
	if (apiUrl.includes("api.anthropic.com")) return "anthropic";
	if (apiUrl.includes("api.cohere.ai")) return "cohere";
	if (apiUrl.includes("api.perplexity.ai")) return "perplexity";
	if (apiUrl.includes("api.mistral.ai")) return "mistral";
	if (apiUrl.includes(":11434") || apiUrl.includes("ollama")) return "ollama";
	if (apiUrl.includes("api.deepinfra.com")) return "deepinfra";
	if (apiUrl.includes("generativelanguage.googleapis.com")) return "gemini";
	if (apiUrl.includes("openrouter.ai")) return "openrouter";
	if (apiUrl.includes("api.z.ai")) return "zai";
	if (apiUrl.includes("api.minimax.io")) return "minimax";
	return "custom";
}

export async function selectAIProvider(config: {
	apiUrl: string;
	apiKey: string;
}) {
	const providerName = getProviderName(config.apiUrl);

	switch (providerName) {
		case "openai":
			return (await import("@ai-sdk/openai")).createOpenAI({
				apiKey: config.apiKey,
				baseURL: config.apiUrl,
				fetch: guardedFetch,
			});
		case "azure":
			// Azure OpenAI-compatible endpoints already include /v1 in the path.
			// Using createAzure with such URLs causes a doubled /v1//v1/ suffix.
			if (config.apiUrl.includes("/v1")) {
				return (
					await import("@ai-sdk/openai-compatible")
				).createOpenAICompatible({
					name: "azure",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						"api-key": config.apiKey,
						Authorization: `Bearer ${config.apiKey}`,
					},
				});
			}
			return (await import("@ai-sdk/azure")).createAzure({
				apiKey: config.apiKey,
				baseURL: config.apiUrl,
				fetch: guardedFetch,
			});
		case "anthropic":
			return (await import("@ai-sdk/anthropic")).createAnthropic({
				apiKey: config.apiKey,
				baseURL: config.apiUrl,
				fetch: guardedFetch,
			});
		case "cohere":
			return (await import("@ai-sdk/cohere")).createCohere({
				baseURL: config.apiUrl,
				fetch: guardedFetch,
				apiKey: config.apiKey,
			});
		case "perplexity":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "perplexity",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
						"X-Pplx-Integration": "dokploy",
					},
				},
			);
		case "mistral":
			return (await import("@ai-sdk/mistral")).createMistral({
				baseURL: config.apiUrl,
				fetch: guardedFetch,
				apiKey: config.apiKey,
			});
		case "ollama":
			return (await import("ai-sdk-ollama")).createOllama({
				baseURL: config.apiUrl,
				fetch: guardedFetch,
				headers: config.apiKey
					? { Authorization: `Bearer ${config.apiKey}` }
					: undefined,
			});
		case "deepinfra":
			return (await import("@ai-sdk/deepinfra")).createDeepInfra({
				baseURL: config.apiUrl,
				fetch: guardedFetch,
				apiKey: config.apiKey,
			});
		case "gemini":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "gemini",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
					},
				},
			);
		case "openrouter":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "openrouter",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
					},
				},
			);
		case "zai":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "zai",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
					},
				},
			);
		case "minimax":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "minimax",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
					},
				},
			);
		case "custom":
			return (await import("@ai-sdk/openai-compatible")).createOpenAICompatible(
				{
					name: "custom",
					baseURL: config.apiUrl,
					fetch: guardedFetch,
					headers: {
						Authorization: `Bearer ${config.apiKey}`,
					},
				},
			);
		default:
			throw new Error(`Unsupported AI provider: ${providerName}`);
	}
}

export const getProviderHeaders = (
	apiUrl: string,
	apiKey: string,
): Record<string, string> => {
	// Anthropic
	if (apiUrl.includes("anthropic")) {
		return {
			"x-api-key": apiKey,
			"anthropic-version": "2023-06-01",
		};
	}

	// Mistral
	if (apiUrl.includes("mistral")) {
		return {
			Authorization: `Bearer ${apiKey}`,
		};
	}

	// Default (OpenAI style)
	return {
		Authorization: `Bearer ${apiKey}`,
	};
};
export interface Model {
	id: string;
	object: string;
	created: number;
	owned_by: string;
}
