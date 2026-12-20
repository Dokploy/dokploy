import { useCallback } from "react";

// Reused dashboard components bring their own Card title. When a page container
// holds a single one, that title repeats the tab or page heading, so the
// container is flagged and styles.css hides it.
export const useSoloCard = () =>
	useCallback((el: HTMLElement | null) => {
		if (!el) return;
		const update = () => {
			let top = 0;
			for (const card of el.querySelectorAll('[data-slot="card"]')) {
				if (!card.parentElement?.closest('[data-slot="card"]')) top++;
			}
			el.toggleAttribute("data-solo-card", top === 1);
		};
		update();
		const observer = new MutationObserver(update);
		observer.observe(el, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, []);
