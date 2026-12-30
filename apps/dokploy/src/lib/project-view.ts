export const PROJECT_VIEW_KEY = "project-services-view";

/** Kept on <html>, so the skeleton shown before React runs already matches the view. */
export const markProjectView = (view: string) => {
	document.documentElement.dataset.projectView = view;
};
