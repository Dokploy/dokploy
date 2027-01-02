const TAG_FILTER_KEY = "projectsTagFilter";

export const readTagFilter = (): string[] => {
	try {
		const saved = JSON.parse(localStorage.getItem(TAG_FILTER_KEY) ?? "[]");
		return Array.isArray(saved)
			? saved.filter((id): id is string => typeof id === "string")
			: [];
	} catch {
		return [];
	}
};

export const saveTagFilter = (tagIds: string[]) => {
	localStorage.setItem(TAG_FILTER_KEY, JSON.stringify(tagIds));
};
