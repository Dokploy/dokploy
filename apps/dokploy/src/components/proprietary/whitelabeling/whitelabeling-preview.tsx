import { useTheme } from "next-themes";

interface WhitelabelingPreviewProps {
	config: {
		appName?: string;
		logoUrl?: string;
		logoLightUrl?: string;
		dualModeBranding?: boolean;
		footerText?: string;
	};
}

export function WhitelabelingPreview({ config }: WhitelabelingPreviewProps) {
	const appName = config.appName || "Dokploy";
	const { resolvedTheme } = useTheme();
	const effectiveLogoUrl =
		config.dualModeBranding && resolvedTheme === "light" && config.logoLightUrl
			? config.logoLightUrl
			: config.logoUrl;

	return (
		<div className="overflow-hidden rounded-xl border border-v2-border bg-v2-surface">
			<div className="flex items-center gap-2.5 border-v2-line border-b px-4 py-3">
				{effectiveLogoUrl ? (
					<img
						src={effectiveLogoUrl}
						alt="Logo preview"
						className="size-7 rounded-sm object-contain"
					/>
				) : (
					<div className="flex size-7 items-center justify-center rounded-sm bg-primary font-semibold text-primary-foreground text-xs">
						{appName.charAt(0).toUpperCase()}
					</div>
				)}
				<span className="font-medium text-sm">{appName}</span>
			</div>
			<div className="flex items-center gap-2 px-4 py-3">
				<div className="rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground text-xs">
					Button
				</div>
				<div className="rounded-md border px-2.5 py-1 font-medium text-xs">
					Secondary
				</div>
				{config.footerText && (
					<span className="ml-auto truncate text-v2-muted text-xs">
						{config.footerText}
					</span>
				)}
			</div>
		</div>
	);
}
