"use client";

import {
	CircleCheckIcon,
	InfoIcon,
	Loader2Icon,
	OctagonXIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
	const { theme = "system", forcedTheme } = useTheme();

	return (
		<Sonner
			theme={(forcedTheme ?? theme) as ToasterProps["theme"]}
			className="toaster group"
			position="bottom-right"
			visibleToasts={4}
			gap={8}
			icons={{
				success: <CircleCheckIcon className="size-4 text-emerald-500" />,
				info: <InfoIcon className="size-4 text-sky-500" />,
				warning: <TriangleAlertIcon className="size-4 text-amber-500" />,
				error: <OctagonXIcon className="size-4 text-red-500" />,
				loading: (
					<Loader2Icon className="size-4 animate-spin text-muted-foreground" />
				),
			}}
			toastOptions={{
				classNames: {
					toast:
						"group/toast w-full! items-start! gap-2.5! rounded-lg! border! border-border! bg-popover! px-3.5! py-3! text-popover-foreground! shadow-lg! shadow-black/5! dark:shadow-black/40!",
					icon: "mt-px! size-4! shrink-0!",
					content: "gap-0.5!",
					title: "text-[13px]! font-medium! leading-snug!",
					description: "text-xs! leading-relaxed! text-muted-foreground!",
					actionButton:
						"h-7! rounded-md! bg-primary! px-2.5! text-xs! font-medium! text-primary-foreground!",
					cancelButton:
						"h-7! rounded-md! bg-muted! px-2.5! text-xs! font-medium! text-muted-foreground!",
					closeButton:
						"border-border! bg-popover! text-muted-foreground! hover:text-foreground!",
				},
			}}
			{...props}
		/>
	);
};

export { Toaster };
