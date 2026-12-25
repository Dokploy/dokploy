import micromatch from "micromatch";

export const matchesTriggerTags = (
	tag: string,
	patterns?: string[] | null,
): boolean =>
	!patterns?.length || micromatch([tag], patterns, { bash: true }).length > 0;
