import { parse } from "dotenv";

export interface EnvLayer<S = string> {
	source: S;
	env: string | null | undefined;
}

export interface LayeredEnvVar<S = string> {
	key: string;
	value: string;
	source: S;
	overridden: { value: string; source: S }[];
}

export const mergeEnvLayers = (
	layers: (string | null | undefined)[],
): Record<string, string> =>
	Object.assign({}, ...layers.map((env) => parse(env ?? "")));

// Same order as mergeEnvLayers; newest override first.
export const layerEnvironmentVariables = <S>(
	layers: EnvLayer<S>[],
): LayeredEnvVar<S>[] => {
	const vars = new Map<string, LayeredEnvVar<S>>();
	for (const { source, env } of layers) {
		for (const [key, value] of Object.entries(parse(env ?? ""))) {
			const previous = vars.get(key);
			vars.set(key, {
				key,
				value,
				source,
				overridden: previous
					? [
							{ value: previous.value, source: previous.source },
							...previous.overridden,
						]
					: [],
			});
		}
	}
	return [...vars.values()];
};
