import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect } from "react";
import { useSoloCard } from "~/hooks/use-solo-card";
import { api } from "~/utils/api";
import { SETTINGS_SECTIONS } from "./sections";
import { SettingsNav } from "./settings-nav";

export function SettingsView({
	section,
	children,
}: {
	section?: string;
	children?: ReactNode;
}) {
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const contentRef = useSoloCard();
	const navigate = useNavigate();

	const sections = SETTINGS_SECTIONS.filter(
		(item) =>
			!item.isEnabled ||
			item.isEnabled({ role: auth?.role, isCloud: !!isCloud, permissions }),
	);
	const current =
		sections.find((item) => item.key === section) ??
		(section === "organization"
			? sections.find((item) => item.group === "Organization")
			: undefined) ??
		sections[0];

	useEffect(() => {
		if (
			current &&
			auth &&
			permissions &&
			isCloud !== undefined &&
			current.key !== section
		) {
			navigate({
				to: "/settings/$section",
				params: { section: current.key },
				replace: true,
			});
		}
	}, [current, auth, permissions, isCloud, section, navigate]);

	if (!current) return null;

	return (
		<div className="flex flex-1 flex-col">
			<div className="sticky top-[57px] z-20 box-border flex min-h-14 flex-wrap items-center gap-3 border-border border-b bg-background/85 px-4 py-2 backdrop-blur-md sm:px-8">
				<nav
					aria-label="Breadcrumb"
					className="app-label flex items-center gap-2.5"
				>
					<span>Settings</span>
					<span className="text-muted-foreground/40">/</span>
					<span>{current.group}</span>
					<span className="text-muted-foreground/40">/</span>
					<span className="text-foreground">{current.label}</span>
				</nav>
				<span className="flex-1" />
				<span className="app-label inline-flex h-7 items-center border border-input px-2.5 max-sm:hidden rounded-md">
					{isCloud ? "Cloud" : "Self-hosted"} · {auth?.role}
				</span>
			</div>

			<div className="flex flex-1 flex-wrap max-[760px]:content-start">
				<SettingsNav sections={sections} activeKey={current.key} />
				<div
					key={current.key}
					className="box-border flex min-w-0 max-w-[1200px] flex-[1_1_460px] flex-col gap-7 px-4 pt-8 pb-[72px] sm:px-10 sm:pt-10"
				>
					<div className="flex flex-col gap-2.5">
						<span className="app-label">{current.group}</span>
						<h1 className="m-0 font-medium text-[28px] leading-[1.05] tracking-[-0.04em] sm:text-[36px]">
							{current.label}
						</h1>
						<p className="m-0 max-w-[620px] text-[15px] text-muted-foreground leading-[1.55]">
							{current.description}
						</p>
					</div>
					<div ref={contentRef} className="app-flat">
						{children ?? (
							<Suspense fallback={null}>
								<current.component />
							</Suspense>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
