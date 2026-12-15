import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "~/lib/utils";

interface Props extends React.ComponentPropsWithoutRef<"div"> {
	icon?: React.ReactNode;
	type?: "info" | "success" | "warning" | "error";
}

const iconMap = {
	info: { className: "text-v2-info", icon: Info },
	success: { className: "text-v2-ok", icon: CheckCircle2 },
	warning: { className: "text-v2-warn", icon: AlertCircle },
	error: { className: "text-v2-err", icon: AlertTriangle },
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
				"flex flex-row items-start gap-2.5 rounded-lg border border-v2-line-2 bg-v2-surface px-3 py-2",
				className,
			)}
		>
			<div className={cn("mt-0.5 shrink-0 [&_svg]:size-3.5", iconClassName)}>
				{icon || <Icon />}
			</div>
			<div className="min-w-0 flex-1">
				<span className="whitespace-pre-wrap text-[13px] leading-[1.45] wrap-break-word text-v2-text-2">
					{children}
				</span>
			</div>
		</div>
	);
}
