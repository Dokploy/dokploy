import { ScriptOnce, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ListLoader } from "~/components/shared/list-states";
import { SectionFrame } from "~/components/shared/section-card";
import { Skeleton } from "~/components/ui/skeleton";
import { INFRASTRUCTURE_VIEW_KEY } from "~/lib/infrastructure-view";
import { PROJECT_VIEW_KEY } from "~/lib/project-view";
import { SIDEBAR_STORAGE_KEY } from "~/lib/sidebar";
import { cn } from "~/lib/utils";

// The route config loads this file up front, so it must not import a page.

const Page = ({
	className,
	children,
}: {
	className?: string;
	children: ReactNode;
}) => (
	<div
		aria-busy="true"
		aria-label="Loading"
		className={cn(
			"mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 pt-6 pb-10 sm:px-6",
			className,
		)}
	>
		{children}
	</div>
);

const Title = ({ children }: { children: ReactNode }) => (
	<h1 className="min-h-8 text-xl font-semibold tracking-[-0.01em]">
		{children}
	</h1>
);

const StackCard = ({
	className,
	children,
}: {
	className?: string;
	children: ReactNode;
}) => (
	<div className="app-stack flex min-w-0 flex-col">
		<div className="flex h-8 flex-none items-center px-4">
			<Skeleton className="h-3 w-20" />
		</div>
		<div
			className={cn(
				"app-sheet flex flex-1 flex-col overflow-hidden p-4",
				className,
			)}
		>
			{children}
		</div>
	</div>
);

const CARD_GRID =
	"grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4";

export const HomeSkeleton = () => (
	<Page>
		<div className="flex h-10 items-center justify-between gap-4">
			<Skeleton className="h-6 w-72 max-w-[60%]" />
			<Skeleton className="h-9 w-36" />
		</div>
		<div className="@container">
			<div className="grid grid-cols-2 gap-4 @min-[848px]:grid-cols-4">
				{Array.from({ length: 4 }, (_, i) => (
					<StackCard key={i} className="gap-3">
						<Skeleton className="h-7 w-10" />
						<Skeleton className="h-3 w-28 max-w-full" />
					</StackCard>
				))}
			</div>
		</div>
		<StackCard>
			<div className="grid grid-cols-3 gap-4 sm:gap-8">
				{Array.from({ length: 3 }, (_, i) => (
					<div key={i} className="flex flex-col gap-2">
						<Skeleton className="my-0.5 h-3 w-20 max-w-full" />
						<Skeleton className="h-7 w-8" />
					</div>
				))}
			</div>
		</StackCard>
		<StackCard className="p-0">
			<ListLoader rows={5} />
		</StackCard>
	</Page>
);

export const ProjectsSkeleton = () => (
	<Page>
		<Title>Projects</Title>
		<Skeleton className="h-10 w-full sm:max-w-[380px]" />
		<div className={CARD_GRID}>
			{Array.from({ length: 6 }, (_, i) => (
				<StackCard key={i}>
					<div className="flex items-center gap-3">
						<Skeleton className="size-10" />
						<Skeleton className="h-4 w-32" />
					</div>
					<div className="mt-7 flex justify-between gap-3">
						<Skeleton className="h-3 w-28" />
						<Skeleton className="h-3 w-10" />
					</div>
				</StackCard>
			))}
		</div>
	</Page>
);

export const OverviewSkeleton = () => (
	<Page>
		<Title>Overview</Title>
		<Skeleton className="h-10 w-full max-w-sm" />
		<ListLoader rows={6} />
	</Page>
);

export const InfrastructureSkeleton = () => (
	<Page>
		<Title>Infrastructure</Title>
		<div className="hidden in-data-[infrastructure-view=list]:block">
			<ListLoader rows={3} />
		</div>
		<div className={cn(CARD_GRID, "in-data-[infrastructure-view=list]:hidden")}>
			{Array.from({ length: 3 }, (_, i) => (
				<StackCard key={i}>
					<div className="flex items-center gap-3">
						<Skeleton className="size-10" />
						<div className="flex flex-1 flex-col gap-2">
							<Skeleton className="h-4 w-32" />
							<Skeleton className="h-3 w-24" />
						</div>
					</div>
					<Skeleton className="mt-8 h-8 w-full" />
				</StackCard>
			))}
		</div>
	</Page>
);

export const SettingsSkeleton = () => (
	<Page>
		<div className="flex flex-col gap-2.5 py-1">
			<Skeleton className="h-5 w-36" />
			<Skeleton className="h-3.5 w-72 max-w-full" />
		</div>
		<ListLoader rows={5} />
	</Page>
);

export const ServicesGridSkeleton = () => (
	<div
		aria-busy="true"
		aria-label="Loading"
		className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-4"
	>
		<SectionFrame>
			<div className="flex flex-1 flex-col p-4 sm:p-6">
				<div className="flex flex-wrap items-center gap-2.5 pb-5">
					<Skeleton className="h-9 w-full sm:w-auto sm:max-w-xs sm:min-w-48 sm:flex-1" />
					<Skeleton className="h-9 w-40 max-sm:flex-1" />
					<Skeleton className="h-9 w-48 max-sm:flex-1" />
				</div>
				<div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
					{Array.from({ length: 6 }, (_, i) => (
						<div
							key={i}
							className="flex min-h-[140px] flex-col rounded-xl border border-border bg-card p-5"
						>
							<div className="flex items-center gap-2.5">
								<Skeleton className="size-5.5 flex-none" />
								<div className="flex flex-col gap-1.5">
									<Skeleton className="h-3.5 w-28" />
									<Skeleton className="h-3 w-20" />
								</div>
							</div>
							<Skeleton className="mt-auto h-3 w-32" />
						</div>
					))}
				</div>
			</div>
		</SectionFrame>
	</div>
);

export const CanvasSkeleton = () => (
	<div
		aria-busy="true"
		aria-label="Loading"
		className="flex min-h-0 min-w-0 flex-1 flex-wrap content-center items-center justify-center gap-10 overflow-hidden bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] bg-size-[22px_22px] p-6"
	>
		{Array.from({ length: 6 }, (_, i) => (
			<div
				key={i}
				className={cn(
					// Late, so a short load goes straight to the real cards instead of flashing these first.
					"app-sheet flex h-[86px] w-60 flex-none animate-in flex-col fade-in-0 delay-300 duration-200 fill-mode-backwards",
					i > 2 && "max-md:hidden",
				)}
			>
				<div className="flex flex-1 items-center gap-2.5 border-b border-border px-3.5">
					<Skeleton className="size-5" />
					<Skeleton className="h-3.5 w-24" />
					<Skeleton className="ml-auto h-3 w-12" />
				</div>
				<div className="flex h-9 flex-none items-center justify-between px-3.5">
					<Skeleton className="h-3 w-20" />
					<Skeleton className="h-3 w-16" />
				</div>
			</div>
		))}
	</div>
);

// The server doesn't know which view was last used, so it sends both and CSS picks one.
export const ProjectSkeleton = () => (
	<>
		<div className="flex min-h-0 min-w-0 flex-1 in-data-[project-view=grid]:hidden">
			<CanvasSkeleton />
		</div>
		<div className="hidden min-h-0 min-w-0 flex-1 in-data-[project-view=grid]:flex">
			<ServicesGridSkeleton />
		</div>
	</>
);

const PAGE_SKELETONS: Record<string, () => ReactNode> = {
	home: HomeSkeleton,
	projects: ProjectsSkeleton,
	project: ProjectSkeleton,
	services: OverviewSkeleton,
	infrastructure: InfrastructureSkeleton,
};

const NAV_WIDTHS = ["w-12", "w-16", "w-20", "w-24"];
const GROUP_WIDTHS = ["w-24", "w-16", "w-20", "w-28", "w-20"];

const NavRow = ({ width, className }: { width: string; className: string }) => (
	<div
		className={cn(
			"flex flex-none items-center gap-2 px-2 in-data-sidebar-collapsed:justify-center",
			className,
		)}
	>
		<Skeleton className="size-4 flex-none rounded" />
		<Skeleton className={cn("h-3.5 in-data-sidebar-collapsed:hidden", width)} />
	</div>
);

export const AppSkeleton = () => {
	const root = useLocation({
		select: (location) => location.pathname.split("/")[1] ?? "",
	});
	const PageSkeleton = PAGE_SKELETONS[root] ?? SettingsSkeleton;

	return (
		<div
			data-app-shell
			className="flex h-dvh flex-col overflow-hidden bg-sidebar"
		>
			{/* The server can't know what is saved in the browser, and waiting for React would make it jump. */}
			<ScriptOnce>
				{`try{if(localStorage.getItem("${SIDEBAR_STORAGE_KEY}")==="true")document.documentElement.dataset.sidebarCollapsed="";document.documentElement.dataset.projectView=localStorage.getItem("${PROJECT_VIEW_KEY}")||"canvas";document.documentElement.dataset.infrastructureView=localStorage.getItem("${INFRASTRUCTURE_VIEW_KEY}")||"grid"}catch{}`}
			</ScriptOnce>
			<div className="flex h-14 flex-none items-center gap-3 px-4 md:pr-6">
				<Skeleton className="size-8 flex-none rounded-lg md:hidden" />
				<div className="flex h-10 items-center gap-2.5 rounded-lg border border-input px-2 w-56 in-data-sidebar-collapsed:size-8 in-data-sidebar-collapsed:px-[3px] max-md:hidden">
					<Skeleton className="size-6 flex-none rounded-full" />
					<Skeleton className="h-3.5 w-28 in-data-sidebar-collapsed:hidden" />
				</div>
				<span className="flex-1" />
				<Skeleton className="size-8 rounded-lg" />
				<Skeleton className="size-8 rounded-lg" />
			</div>
			<div className="flex min-h-0 flex-1">
				<div className="flex w-64 flex-none flex-col gap-4 overflow-hidden p-4 in-data-sidebar-collapsed:w-16 max-md:hidden">
					<div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
						{NAV_WIDTHS.map((width) => (
							<NavRow key={width} width={width} className="h-9" />
						))}
						<div className="flex-none px-2 pt-4.5 pb-1.5 in-data-sidebar-collapsed:invisible in-data-sidebar-collapsed:py-0.5">
							<Skeleton className="h-3 w-12 in-data-sidebar-collapsed:w-full" />
						</div>
						{GROUP_WIDTHS.map((width, i) => (
							<NavRow key={i} width={width} className="h-10" />
						))}
					</div>
					<div className="grid flex-none grid-cols-2 gap-1 in-data-sidebar-collapsed:grid-cols-1">
						<Skeleton className="h-8 rounded-lg" />
						<Skeleton className="h-8 rounded-lg" />
					</div>
					<div className="-mx-4 flex-none border-t border-sidebar-border px-4 pt-3">
						<div className="flex items-center gap-2 in-data-sidebar-collapsed:flex-col">
							<div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-input px-2 in-data-sidebar-collapsed:size-8 in-data-sidebar-collapsed:flex-none in-data-sidebar-collapsed:justify-center in-data-sidebar-collapsed:px-0">
								<Skeleton className="size-6 flex-none rounded-full" />
								<Skeleton className="h-3.5 w-20 in-data-sidebar-collapsed:hidden" />
							</div>
							<Skeleton className="size-10 flex-none rounded-lg in-data-sidebar-collapsed:size-8" />
						</div>
						<div className="mt-3 h-4 in-data-sidebar-collapsed:hidden" />
					</div>
				</div>
				<div className="flex min-w-0 flex-1 flex-col overflow-hidden border-t border-border bg-background md:rounded-tl-xl md:border-l">
					<PageSkeleton />
				</div>
			</div>
		</div>
	);
};
