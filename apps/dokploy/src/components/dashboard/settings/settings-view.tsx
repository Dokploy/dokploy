import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect } from "react";
import { HeaderTitle } from "~/components/layouts/header";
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
		sections.find((item) => item.group !== "Account") ??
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

	// Members and Tags are tabs of one page, so they share its heading.
	const { label, description } =
		current.group === "Organization"
			? {
					label: "Organization",
					description:
						"Members, roles, project access and tags for this organization.",
				}
			: current;

	return (
		<div className="flex flex-1 flex-col">
			<HeaderTitle>{label}</HeaderTitle>
			<div className="flex flex-1 flex-wrap max-[760px]:content-start">
				<div
					key={current.key}
					className="box-border flex min-w-0 max-w-[1200px] flex-[1_1_460px] flex-col gap-5 px-4 pt-6 pb-[72px] sm:px-6"
				>
					<div className="flex flex-col gap-1">
						<h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">
							{label}
						</h1>
						<p className="m-0 max-w-[620px] text-sm text-muted-foreground">
							{description}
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
