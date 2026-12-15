import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { cn } from "~/lib/utils";

const THEMES = [
	{ value: "system", label: "System", icon: Monitor },
	{ value: "light", label: "Light", icon: Sun },
	{ value: "dark", label: "Dark", icon: Moon },
] as const;

export function ThemeSwitcher({ className }: { className?: string }) {
	const { theme, setTheme } = useTheme();

	return (
		<div
			className={cn(
				"inline-flex items-center gap-0.5 rounded-full border border-input p-0.5",
				className,
			)}
		>
			{THEMES.map(({ value, label, icon: Icon }) => (
				<button
					key={value}
					type="button"
					aria-pressed={theme === value}
					aria-label={label}
					title={label}
					onClick={() => setTheme(value)}
					className={cn(
						"flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground",
						theme === value && "bg-accent text-foreground",
					)}
				>
					<Icon className="size-3.5" />
				</button>
			))}
		</div>
	);
}
