import { isValidElement, type ReactNode } from "react";
import { toast } from "sonner";
import {
	DEMO_CLOUD_URL,
	DEMO_READ_ONLY_MESSAGE,
	isDemoReadOnlyError,
} from "./demo";

let quietUntil = 0;
let guardInstalled = false;

const mentionsReadOnly = (node: ReactNode): boolean => {
	if (typeof node === "string") return node.includes(DEMO_READ_ONLY_MESSAGE);
	if (Array.isArray(node)) return node.some(mentionsReadOnly);
	if (isValidElement<{ children?: ReactNode }>(node)) {
		return mentionsReadOnly(node.props.children);
	}
	return false;
};

export const showDemoNotice = () => {
	quietUntil = Date.now() + 2000;
	toast.info("You're in the Dokploy demo", {
		id: "dokploy-demo-notice",
		description:
			"This is a read-only interface. You can't perform modification actions.",
		action: {
			label: "Try Cloud",
			onClick: () => window.open(DEMO_CLOUD_URL, "_blank", "noopener"),
		},
	});
};

export const installDemoToastGuard = () => {
	if (guardInstalled) return;
	guardInstalled = true;

	const showError = toast.error;
	toast.error = ((...args: Parameters<typeof toast.error>) => {
		if (typeof args[0] !== "function" && mentionsReadOnly(args[0])) {
			showDemoNotice();
			return "";
		}
		return Date.now() < quietUntil ? "" : showError(...args);
	}) as typeof toast.error;

	const showPromise = toast.promise;
	toast.promise = ((promise, data) => {
		if (!data || data.error === undefined) return showPromise(promise, data);
		const { error, ...rest } = data;
		const pending = typeof promise === "function" ? promise() : promise;
		pending.catch(async (reason: unknown) => {
			if (isDemoReadOnlyError(reason)) return;
			toast.error(typeof error === "function" ? await error(reason) : error);
		});
		return showPromise(pending, rest);
	}) as typeof toast.promise;
};
