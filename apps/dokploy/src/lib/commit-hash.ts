// Webhooks without a commit store "Hash: NEW COMMIT", so only hex hashes count.
export const getShortCommitHash = (description?: string | null) =>
	description
		?.trim()
		.match(/^(?:Commit|Hash):\s*([0-9a-f]{7,64})$/i)?.[1]
		?.slice(0, 7);
