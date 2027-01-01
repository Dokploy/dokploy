export const INFRASTRUCTURE_VIEW_KEY = "infrastructure-view";

export type InfrastructureView = "grid" | "list";

export const readInfrastructureView = (): InfrastructureView =>
	localStorage.getItem(INFRASTRUCTURE_VIEW_KEY) === "list" ? "list" : "grid";

/** Kept on <html>, so the skeleton shown before React runs already matches the view. */
export const saveInfrastructureView = (view: InfrastructureView) => {
	localStorage.setItem(INFRASTRUCTURE_VIEW_KEY, view);
	document.documentElement.dataset.infrastructureView = view;
};
