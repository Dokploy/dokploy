import type { infisicalVaultConfigSchema } from "@dokploy/server/db/schema";
import type { z } from "zod";
import { type VaultClient, vaultFetch } from "./types";

type InfisicalConfig = z.infer<typeof infisicalVaultConfigSchema>;

const baseUrl = (config: InfisicalConfig) => config.siteUrl.replace(/\/+$/, "");

const login = async (config: InfisicalConfig) => {
	const response = await vaultFetch(
		`${baseUrl(config)}/api/v1/auth/universal-auth/login`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				clientId: config.clientId,
				clientSecret: config.clientSecret,
			}),
		},
	);

	if (!response.ok) {
		throw new Error(
			`Infisical: authentication failed (status ${response.status})`,
		);
	}

	const body = (await response.json()) as { accessToken?: string };
	if (!body.accessToken) {
		throw new Error("Infisical: no access token returned");
	}
	return body.accessToken;
};

// A reference may address a folder: `<path>:<KEY>`, mirroring the HashiCorp
// client in this directory. Without a colon the whole ref is the secret name
// and the provider's own `secretPath` is used, which is the previous
// behaviour. Dots cannot serve as the separator here because Infisical allows
// them inside secret names, so `a.b.C` is genuinely ambiguous.
const parseRef = (ref: string) => {
	const separatorIndex = ref.lastIndexOf(":");
	if (separatorIndex === -1) {
		return { path: null, key: ref };
	}
	const path = ref.slice(0, separatorIndex);
	const key = ref.slice(separatorIndex + 1);
	if (!path || !key) {
		throw new Error(
			`Invalid Infisical reference "${ref}": expected format <path>:<KEY> (e.g. external/sentry:SENTRY_DSN)`,
		);
	}
	return { path, key };
};

const resolveSecretPath = (config: InfisicalConfig, refPath: string | null) => {
	if (!refPath) {
		return config.secretPath;
	}
	if (refPath.startsWith("/")) {
		return refPath;
	}
	const base = config.secretPath.replace(/\/+$/, "");
	return `${base}/${refPath}`;
};

// One login serves every path a batch of refs touches.
const readPath = async (
	config: InfisicalConfig,
	accessToken: string,
	secretPath: string,
	recursive = false,
) => {
	const params = new URLSearchParams({
		workspaceId: config.projectId,
		environment: config.environmentSlug,
		secretPath,
		// Infisical's list endpoint leaves secret references (`${env.folder.KEY}`)
		// unexpanded unless asked, so without this a referencing secret arrives as
		// the literal `${...}` string, lands in the generated .env and the deploy
		// still reports success. Single secrets read via /raw/{name} expand by
		// default, which makes the difference easy to miss in the UI.
		expandSecretReferences: "true",
		// Secrets pulled in through "Import Secrets" are not part of `secrets`:
		// they come back in a separate `imports` array, and only when this is
		// asked for. Note the snake_case — `includeImports` is silently ignored
		// (the request still returns 200 with an empty `imports`), which is why
		// an imported secret looked like it simply did not exist.
		include_imports: "true",
	});
	if (recursive) {
		params.set("recursive", "true");
	}
	const response = await vaultFetch(
		`${baseUrl(config)}/api/v3/secrets/raw?${params.toString()}`,
		{ headers: { Authorization: `Bearer ${accessToken}` } },
	);

	if (!response.ok) {
		throw new Error(
			`Infisical: failed to fetch secrets at "${secretPath}" (status ${response.status})`,
		);
	}

	const body = (await response.json()) as {
		secrets?: {
			id?: string;
			_id?: string;
			secretKey: string;
			secretValue: string;
		}[];
		imports?: {
			secrets?: {
				id?: string;
				_id?: string;
				secretKey: string;
				secretValue: string;
			}[];
		}[];
	};

	const secrets = new Map<string, { id?: string; value: string } | null>();
	// A recursive response flattens imports from all folders, so their
	// precedence relative to other folders' secrets cannot be determined.
	// When a subfolder imports another folder in the same subtree, Infisical
	// returns that secret in both `secrets` and `imports` with the same id;
	// keep it unambiguous when both id and value match.
	const addSecret = ({
		id,
		_id,
		secretKey,
		secretValue,
	}: {
		id?: string;
		_id?: string;
		secretKey: string;
		secretValue: string;
	}) => {
		const secretId = id ?? _id;
		if (!recursive || !secrets.has(secretKey)) {
			secrets.set(secretKey, { id: secretId, value: secretValue });
			return;
		}
		const existing = secrets.get(secretKey);
		if (
			existing &&
			secretId !== undefined &&
			existing.id === secretId &&
			existing.value === secretValue
		) {
			return;
		}
		secrets.set(secretKey, null);
	};
	// In a single folder, local secrets override imported ones.
	for (const imported of body.imports ?? []) {
		for (const secret of imported.secrets ?? []) {
			addSecret(secret);
		}
	}
	for (const secret of body.secrets ?? []) {
		addSecret(secret);
	}
	return new Map(
		[...secrets.entries()].map(([key, entry]) => [
			key,
			entry === null ? null : entry.value,
		]),
	);
};

export const infisicalClient: VaultClient<InfisicalConfig> = {
	async getSecrets(config, refs) {
		const byPath = new Map<
			string,
			{ ref: string; key: string; path: string | null }[]
		>();
		for (const ref of refs) {
			const { path, key } = parseRef(ref);
			const secretPath = resolveSecretPath(config, path);
			byPath.set(secretPath, [
				...(byPath.get(secretPath) ?? []),
				{ ref, key, path },
			]);
		}

		const accessToken = await login(config);
		const result: Record<string, string> = {};
		await Promise.all(
			[...byPath.entries()].map(async ([secretPath, pathRefs]) => {
				const secrets = await readPath(config, accessToken, secretPath);
				const descendants =
					config.includeSubfolders &&
					pathRefs.some(({ path, key }) => path === null && !secrets.has(key))
						? await readPath(config, accessToken, secretPath, true)
						: undefined;
				for (const { ref, path, key } of pathRefs) {
					const value =
						secrets.get(key) ??
						(path === null ? descendants?.get(key) : undefined);
					if (value === null) {
						throw new Error(
							`Infisical: secret "${key}" matches multiple secrets under "${secretPath}". Use <path>:<KEY> to select a folder.`,
						);
					}
					if (value === undefined) {
						// The path is only worth naming when the ref asked for one;
						// for a bare ref the wording stays as it was, so existing
						// error messages don't change for anyone.
						throw new Error(
							path
								? `Infisical: secret "${key}" not found at "${secretPath}" in environment "${config.environmentSlug}"`
								: `Infisical: secret "${key}" not found in environment "${config.environmentSlug}"`,
						);
					}
					result[ref] = value;
				}
			}),
		);
		return result;
	},

	async testConnection(config) {
		await readPath(
			config,
			await login(config),
			config.secretPath,
			config.includeSubfolders,
		);
	},

	async listSecretNames(config) {
		const accessToken = await login(config);
		if (!config.includeSubfolders) {
			const secrets = await readPath(config, accessToken, config.secretPath);
			return [...secrets.keys()];
		}
		const [secrets, descendants] = await Promise.all([
			readPath(config, accessToken, config.secretPath),
			readPath(config, accessToken, config.secretPath, true),
		]);
		for (const [key, value] of descendants) {
			if (value !== null && !secrets.has(key)) {
				secrets.set(key, value);
			}
		}
		return [...secrets.keys()];
	},
};
