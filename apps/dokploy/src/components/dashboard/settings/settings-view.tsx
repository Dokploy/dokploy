import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect } from "react";
import { Breadcrumbs } from "~/components/layouts/breadcrumbs";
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
			<Breadcrumbs
				items={[
					{ label: "Settings" },
					{ label: current.group },
					{ label: current.label },
				]}
			/>
			<div className="flex flex-1 flex-col">
				<div
					key={current.key}
					className="box-border mx-auto flex w-full min-w-0 max-w-[1200px] flex-col px-4 pt-8 pb-[72px] sm:px-10 sm:pt-10"
				>
					<div className="rounded-xl border border-border bg-muted p-1.5 sm:p-2.5">
						<div className="rounded-lg bg-background">
							<div className="flex flex-col gap-1.5 border-border border-b p-4 sm:p-6">
								<h1 className="m-0 flex items-center gap-2 font-medium text-xl tracking-tight">
									<current.icon
										className="size-6 flex-none text-muted-foreground"
										aria-hidden
									/>
									{current.label}
								</h1>
								<p className="m-0 text-sm text-muted-foreground">
									{current.description}
								</p>
							</div>
							<div ref={contentRef} className="app-flat p-4 sm:p-6">
								{children ?? (
									<Suspense fallback={null}>
										<current.component />
									</Suspense>
								)}
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
