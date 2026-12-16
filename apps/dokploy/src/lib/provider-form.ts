import type {
	FieldValues,
	Path,
	PathValue,
	UseFormReturn,
} from "react-hook-form";

export interface ProviderWithGitMeta {
	gitProvider?: {
		createdAt?: string | null;
	} | null;
}

export const UNSAVED_CHANGES_MESSAGE =
	"You have unsaved provider changes. Are you sure you want to leave and discard them?";

/**
 * Picks the single configured provider account, or the most recently created
 * one when multiple accounts exist.
 */
export const pickDefaultProviderId = <T extends ProviderWithGitMeta>(
	providers: readonly T[] | undefined,
	getId: (provider: T) => string,
): string | undefined => {
	if (!providers || providers.length === 0) {
		return undefined;
	}

	if (providers.length === 1) {
		const single = providers[0];
		return single ? getId(single) : undefined;
	}

	let latest = providers[0];
	let latestTimestamp = Number.NEGATIVE_INFINITY;

	for (const provider of providers) {
		const rawDate = provider.gitProvider?.createdAt;
		const parsed = rawDate ? Date.parse(rawDate) : Number.NaN;
		if (!Number.isNaN(parsed) && parsed > latestTimestamp) {
			latestTimestamp = parsed;
			latest = provider;
		}
	}

	return latest ? getId(latest) : undefined;
};

/**
 * Picks the branch to preselect for a repository: the sole branch when only
 * one exists, or the repository's default branch when present in `branches`.
 */
export const pickDefaultBranch = (
	branches: readonly { name: string }[] | undefined,
	preferredDefaultBranch?: string | null,
): string | undefined => {
	if (!branches || branches.length === 0) {
		return undefined;
	}

	if (branches.length === 1) {
		return branches[0]?.name;
	}

	if (
		preferredDefaultBranch &&
		branches.some((branch) => branch.name === preferredDefaultBranch)
	) {
		return preferredDefaultBranch;
	}

	return undefined;
};

const isFormValueEqual = (a: unknown, b: unknown): boolean => {
	if (Object.is(a, b)) {
		return true;
	}
	if (
		typeof a !== "object" ||
		typeof b !== "object" ||
		a === null ||
		b === null
	) {
		return false;
	}
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
			return false;
		}
		return a.every((item, index) => isFormValueEqual(item, b[index]));
	}
	const aObj = a as Record<string, unknown>;
	const bObj = b as Record<string, unknown>;
	const keys = new Set([...Object.keys(aObj), ...Object.keys(bObj)]);
	for (const key of keys) {
		if (!isFormValueEqual(aObj[key], bObj[key])) {
			return false;
		}
	}
	return true;
};

/**
 * Resets form defaults to the submitted payload while preserving any edits
 * made while the save request was still in flight. Returns true if newer
 * unsaved edits were preserved.
 */
export const resetFormAfterSave = <T extends FieldValues>(
	form: Pick<UseFormReturn<T>, "getValues" | "reset" | "setValue">,
	submittedValues: T,
): boolean => {
	const liveValues = form.getValues();
	const dirtyEntries: Array<[Path<T>, PathValue<T, Path<T>>]> = [];

	const keys = new Set([
		...Object.keys(submittedValues),
		...Object.keys(liveValues),
	]);

	for (const key of keys) {
		const typedKey = key as Path<T>;
		const currentValue = liveValues[key];
		const savedValue = submittedValues[key];
		if (!isFormValueEqual(currentValue, savedValue)) {
			dirtyEntries.push([typedKey, currentValue as PathValue<T, Path<T>>]);
		}
	}

	form.reset(submittedValues);

	for (const [key, value] of dirtyEntries) {
		form.setValue(key, value, {
			shouldDirty: true,
			shouldTouch: true,
		});
	}

	return dirtyEntries.length > 0;
};

const cloneFormValue = <V>(value: V): V => {
	if (Array.isArray(value)) {
		return value.map(cloneFormValue) as V;
	}
	if (value instanceof Date) {
		return new Date(value.getTime()) as V;
	}
	if (value && typeof value === "object") {
		const copy: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value)) {
			copy[key] = cloneFormValue(entry);
		}
		return copy as V;
	}
	return value;
};

const setValueAtPath = (
	target: Record<string, unknown>,
	path: string,
	value: unknown,
): void => {
	const segments = path.split(".");
	let current: Record<string, unknown> = target;

	for (let i = 0; i < segments.length - 1; i++) {
		const key = segments[i];
		if (!key) {
			continue;
		}
		const existing = current[key];
		if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
			current[key] = {};
		}
		current = current[key] as Record<string, unknown>;
	}

	const lastKey = segments[segments.length - 1];
	if (lastKey) {
		current[lastKey] = value;
	}
};

const getValueAtPath = (
	target: Record<string, unknown>,
	path: string,
): unknown => {
	let current: unknown = target;
	for (const segment of path.split(".")) {
		if (!segment) {
			continue;
		}
		if (!current || typeof current !== "object" || Array.isArray(current)) {
			return undefined;
		}
		current = (current as Record<string, unknown>)[segment];
	}
	return current;
};

/**
 * Applies an auto-selected value to `name` without marking the form dirty,
 * promoting it into baseline defaults when the field had no saved default.
 */
export const setAutoSelectedField = <
	T extends FieldValues,
	TFieldName extends Path<T>,
>(
	form: Pick<UseFormReturn<T>, "getValues" | "reset" | "setValue"> & {
		control?: unknown;
		formState?: { defaultValues?: unknown };
	},
	name: TFieldName,
	value: PathValue<T, TFieldName>,
): void => {
	const internalDefaults = (
		form.control as { _defaultValues?: Partial<T> } | undefined
	)?._defaultValues;
	const baseDefaults =
		internalDefaults ??
		(form.formState?.defaultValues as Partial<T> | undefined) ??
		form.getValues();
	const nextDefaults = cloneFormValue(baseDefaults) as Record<string, unknown>;
	const existingDefault = getValueAtPath(nextDefaults, String(name));

	form.setValue(name, value, { shouldDirty: false });

	if (
		existingDefault === undefined ||
		existingDefault === null ||
		existingDefault === ""
	) {
		setValueAtPath(nextDefaults, String(name), cloneFormValue(value));
		form.reset(nextDefaults as T, {
			keepValues: true,
			keepDirty: true,
			keepDirtyValues: true,
			keepTouched: true,
			keepErrors: true,
			keepIsSubmitted: true,
			keepIsSubmitSuccessful: true,
			keepIsValid: true,
			keepSubmitCount: true,
		});
	}
};
