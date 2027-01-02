import { selectAIProvider } from "./select-ai-provider";

interface AiSettings {
	name: string;
	model: string;
	apiUrl: string;
	apiKey: string;
}

export const generateAnswer = async (settings: AiSettings, prompt: string) => {
	const { APICallError, RetryError, generateText } = await import("ai");
	const provider = await selectAIProvider(settings);
	const source = `${settings.name} (${settings.model})`;
	const emptyResponse = `${source} returned an empty response. Try again or use another provider.`;

	const result = await generateText({
		model: provider(settings.model),
		prompt,
	}).catch((error: unknown) => {
		const cause = RetryError.isInstance(error) ? error.lastError : error;
		if (!APICallError.isInstance(cause) || !cause.statusCode) throw error;

		const { statusCode, responseBody, message } = cause;
		if (statusCode >= 200 && statusCode < 300) {
			// The body stays out of the message: the API URL is user-defined and may point to an internal service.
			throw new Error(
				responseBody?.trim()
					? `${source} returned a response Dokploy couldn't read (HTTP ${statusCode}). Check the API URL of the provider.`
					: emptyResponse,
				{ cause: error },
			);
		}
		if (!message.trim()) {
			throw new Error(`${source} returned HTTP ${statusCode}.`, {
				cause: error,
			});
		}
		throw error;
	});

	if (!result.text.trim()) {
		throw new Error(
			result.finishReason === "length"
				? `${source} reached its output limit before writing an answer.`
				: emptyResponse,
		);
	}
	return result.text;
};
