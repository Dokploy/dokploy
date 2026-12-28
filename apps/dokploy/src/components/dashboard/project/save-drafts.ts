export interface Draft {
	key: string;
	/** Settings section the form lives in, so the pop-up can open it. */
	sectionId: string;
	label: string;
	/** Shows field errors and returns false when the draft can't be saved. */
	validate: () => Promise<boolean>;
	/** Rejects when the server refuses the change. */
	save: () => Promise<void>;
	discard: () => void;
}

export type SaveResult =
	| { invalid: Draft }
	| { saved: Draft[]; failed: { draft: Draft; message: string }[] };

export const saveDrafts = async (drafts: Draft[]): Promise<SaveResult> => {
	for (const draft of drafts) {
		if (!(await draft.validate())) return { invalid: draft };
	}
	const saved: Draft[] = [];
	const failed: { draft: Draft; message: string }[] = [];
	// One at a time: most of these write to the same service record.
	for (const draft of drafts) {
		try {
			await draft.save();
			saved.push(draft);
		} catch (error) {
			failed.push({
				draft,
				message: error instanceof Error ? error.message : "Couldn't be saved",
			});
		}
	}
	return { saved, failed };
};

// Inputs turn an unset value into "", which must not count as an edit.
const comparable = (value: unknown): unknown => {
	if (value === "" || value === null) return undefined;
	if (Array.isArray(value)) {
		return value.length ? value.map((v) => comparable(v) ?? null) : undefined;
	}
	if (typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value as object)
				.map(([k, v]) => [k, comparable(v)] as const)
				.sort(([a], [b]) => a.localeCompare(b)),
		);
	}
	return value;
};

export const isSameValue = (a: unknown, b: unknown) =>
	JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));
