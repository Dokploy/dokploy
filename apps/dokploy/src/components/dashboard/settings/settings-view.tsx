import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect } from "react";
import { HeaderTitle } from "~/components/layouts/header";
import { SectionCard } from "~/components/shared/section-card";
import { useSoloCard } from "~/hooks/use-solo-card";
import { api } from "~/utils/api";
import { SETTINGS_SECTIONS } from "./sections";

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
			<HeaderTitle>{current.label}</HeaderTitle>
			<div className="flex flex-1 flex-col">
				<div
					key={current.key}
					className="box-border mx-auto flex w-full min-w-0 max-w-[1200px] flex-col px-4 pt-8 pb-[72px] sm:px-10 sm:pt-10"
				>
					<SectionCard
						icon={current.icon}
						title={current.label}
						description={current.description}
					>
						<div ref={contentRef} className="app-flat p-4 sm:p-6">
							{children ?? (
								<Suspense fallback={null}>
									<current.component />
								</Suspense>
							)}
						</div>
					</SectionCard>
				</div>
			</div>
		</div>
	);
}
