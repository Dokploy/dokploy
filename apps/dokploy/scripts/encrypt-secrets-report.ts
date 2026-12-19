import type { EncryptSecretsResult } from "@dokploy/server/db/encrypt-secrets";

export const logEncryptSecretsResults = (
	results: EncryptSecretsResult[],
	{ verb = "encrypted" } = {},
) => {
	let changed = 0;
	for (const result of results) {
		changed += result.changed;
		if (result.changed > 0) {
			console.log(
				`  ${result.table}.${result.column}: ${result.changed} ${verb}`,
			);
		}
		if (result.failed !== 0) {
			console.warn(
				`  ${result.table}.${result.column}: ${result.failed === -1 ? "column failed" : `${result.failed} could not be decrypted`}`,
			);
		}
	}
	console.log(
		`Stored secrets: ${changed} ${verb} across ${results.length} columns`,
	);
};
