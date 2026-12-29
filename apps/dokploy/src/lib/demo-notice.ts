import { isValidElement, type ReactNode } from "react";
import { toast } from "sonner";
import {
	DEMO_CLOUD_URL,
	DEMO_READ_ONLY_MESSAGE,
	isDemoReadOnlyError,
} from "./demo";

let blockedErrors = 0;
let blockedUntil = 0;
let guardInstalled = false;

const mentionsReadOnly = (node: ReactNode): boolean => {
	if (typeof node === "string") return node.includes(DEMO_READ_ONLY_MESSAGE);
	if (Array.isArray(node)) return node.some(mentionsReadOnly);
	if (isValidElement<{ children?: ReactNode }>(node)) {
		return mentionsReadOnly(node.props.children);
	}
	return false;
};

const takeBlockedError = () => {
	if (blockedErrors === 0 || Date.now() > blockedUntil) {
		blockedErrors = 0;
		return false;
	}
	blockedErrors -= 1;
	return true;
};

const showDemoNotice = () => {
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

export const onDemoBlocked = () => {
	blockedErrors += 1;
	blockedUntil = Date.now() + 2000;
	showDemoNotice();
};

export const installDemoToastGuard = () => {
	if (guardInstalled) return;
	guardInstalled = true;

	const showError = toast.error;
	toast.error = ((...args: Parameters<typeof toast.error>) => {
		if (typeof args[0] !== "function" && mentionsReadOnly(args[0])) {
			takeBlockedError();
			showDemoNotice();
			return "";
		}
		return takeBlockedError() ? "" : showError(...args);
	}) as typeof toast.error;

	const showPromise = toast.promise;
	toast.promise = ((promise, data) => {
		if (!data || data.error === undefined) return showPromise(promise, data);
		const { error, ...rest } = data;
		const pending = typeof promise === "function" ? promise() : promise;
		pending.catch(async (reason: unknown) => {
			if (isDemoReadOnlyError(reason)) {
				takeBlockedError();
				return;
			}
			toast.error(typeof error === "function" ? await error(reason) : error);
		});
		return showPromise(pending, rest);
	}) as typeof toast.promise;
};
