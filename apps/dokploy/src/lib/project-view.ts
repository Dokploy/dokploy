export const PROJECT_VIEW_KEY = "project-services-view";

export type ProjectView = "canvas" | "grid";

export const readProjectView = (): ProjectView =>
	localStorage.getItem(PROJECT_VIEW_KEY) === "grid" ? "grid" : "canvas";

/** Kept on <html>, so the skeleton shown before React runs already matches the view. */
export const saveProjectView = (view: ProjectView) => {
	localStorage.setItem(PROJECT_VIEW_KEY, view);
	document.documentElement.dataset.projectView = view;
};
