import { Link } from "@tanstack/react-router";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "~/lib/utils";

interface Props extends React.ComponentPropsWithoutRef<"div"> {
	icon?: React.ReactNode;
	type?: "info" | "success" | "warning" | "error";
}

const iconMap = {
	info: { className: "text-blue-600 dark:text-blue-400", icon: Info },
	success: {
		className: "text-green-600 dark:text-green-500",
		icon: CheckCircle2,
	},
	warning: {
		className: "text-yellow-600 dark:text-yellow-500",
		icon: AlertCircle,
	},
	error: { className: "text-destructive", icon: AlertTriangle },
};

export function AlertBlock({
	type = "info",
	icon,
	children,
	className,
	...props
}: Props) {
	const { className: iconClassName, icon: Icon } = iconMap[type];
	return (
		<div
			{...props}
			className={cn(
				"flex flex-row items-start gap-2.5 rounded-lg border border-border bg-card px-3 py-2",
				className,
			)}
		>
			<div className={cn("mt-0.5 shrink-0 [&_svg]:size-3.5", iconClassName)}>
				{icon || <Icon />}
			</div>
			<div className="min-w-0 flex-1">
				<span className="whitespace-pre-wrap text-[13px] leading-[1.45] wrap-break-word text-foreground/85">
					{children}
				</span>
				{typeof children === "string" && <BillingLink message={children} />}
			</div>
		</div>
	);
}

// The server's plan gate error reaches every form; give it a way out.
export function BillingLink({ message }: { message?: string }) {
	if (!message?.startsWith("Subscribe to a plan")) return null;
	return (
		<Link
			to="/settings/$section"
			params={{ section: "billing" }}
			className="ml-1.5 font-medium text-foreground underline-offset-4 hover:underline"
		>
			Go to Billing →
		</Link>
	);
}
