import type { ReactNode } from "react";
import { api } from "~/utils/api";
import { getSettingsSections } from "./sections";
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

	const sections = getSettingsSections({
		role: auth?.role,
		permissions,
		isCloud: !!isCloud,
	});
	// The header links to ?section=organization, which names a group rather than a page.
	const loaded = !!auth && !!permissions && isCloud !== undefined;
	const current = loaded
		? (sections.find((item) => item.key === section) ??
			sections.find((item) => item.group.toLowerCase() === section) ??
			sections[0])
		: undefined;

	return (
		<div className="flex flex-1 flex-col">
			<div className="flex min-h-14 flex-wrap items-center gap-3 border-b border-v2-line px-4 py-2 md:px-8">
				<nav
					aria-label="Breadcrumb"
					className="v2-label flex items-center gap-2.5"
				>
					<span>Settings</span>
					{current && (
						<>
							<span className="text-[#404040]">/</span>
							<span>{current.group}</span>
							<span className="text-[#404040]">/</span>
							<span className="text-v2-text">{current.label}</span>
						</>
					)}
				</nav>
				<span className="flex-1" />
				{auth && (
					<span className="v2-label inline-flex h-7 items-center border border-v2-border px-2.5 max-sm:hidden">
						{isCloud ? "Cloud" : "Self-hosted"} · {auth.role}
					</span>
				)}
			</div>

			<div className="flex flex-1 flex-col md:flex-row">
				<SettingsNav sections={sections} activeKey={current?.key} />
				{current && (
					<div
						key={current.key}
						className="flex min-w-0 max-w-[1200px] flex-1 flex-col gap-7 px-4 pt-8 pb-[72px] md:px-10 md:pt-10"
					>
						<header className="v2-fade-up flex flex-col gap-2.5">
							<span className="v2-label">{current.group}</span>
							<h1 className="text-[36px] leading-[1.05] font-medium tracking-[-0.04em]">
								{current.label}
							</h1>
							<p className="max-w-[620px] text-[15px] leading-[1.55] text-v2-muted">
								{current.description}
							</p>
						</header>
						<div className="v2-fade-up">
							{children ?? <current.component />}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
