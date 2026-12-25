import { useState } from "react";

export const useStoredView = <T extends string>(
	key: string,
	views: readonly T[],
	fallback: () => T,
) => {
	const [view, setView] = useState<T>(() => {
		const saved = localStorage.getItem(key);
		return views.find((v) => v === saved) ?? fallback();
	});

	return [
		view,
		(next: T) => {
			localStorage.setItem(key, next);
			setView(next);
		},
	] as const;
};
