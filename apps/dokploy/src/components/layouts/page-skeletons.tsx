import type { ReactNode } from "react";
import { ListLoader } from "~/components/shared/list-states";
import { Skeleton } from "~/components/ui/skeleton";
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
			"mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-4 pt-6 pb-10 sm:px-6",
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

const StackCard = ({ children }: { children: ReactNode }) => (
	<div className="app-stack flex min-w-0 flex-col">
		<div className="flex h-9 flex-none items-center px-4">
			<Skeleton className="h-3 w-20" />
		</div>
		<div className="app-sheet flex flex-1 flex-col gap-3 p-4">{children}</div>
	</div>
);

export const HomeSkeleton = () => (
	<Page>
		<div className="flex flex-col gap-2.5 py-1">
			<Skeleton className="h-6 w-40" />
			<Skeleton className="h-5 w-56" />
		</div>
		<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
			{Array.from({ length: 4 }, (_, i) => (
				<StackCard key={i}>
					<Skeleton className="h-6 w-12" />
					<Skeleton className="h-3 w-24" />
				</StackCard>
			))}
		</div>
		<StackCard>
			<Skeleton className="h-6 w-full" />
			<Skeleton className="h-1.5 w-full" />
		</StackCard>
		<ListLoader rows={5} />
	</Page>
);

export const ProjectsSkeleton = () => (
	<Page>
		<Title>Projects</Title>
		<Skeleton className="h-9 w-full max-w-sm" />
		<div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5">
			{Array.from({ length: 6 }, (_, i) => (
				<div key={i} className="app-sheet flex h-[180px] flex-col gap-4 p-5">
					<div className="flex items-center gap-3">
						<Skeleton className="size-10" />
						<Skeleton className="h-4 w-32" />
					</div>
					<Skeleton className="h-6 w-24" />
					<Skeleton className="mt-auto h-3 w-full" />
				</div>
			))}
		</div>
	</Page>
);

export const OverviewSkeleton = () => (
	<Page className="max-w-[1400px]">
		<Title>Overview</Title>
		<Skeleton className="h-10 w-full max-w-sm" />
		<ListLoader rows={6} />
	</Page>
);

export const InfrastructureSkeleton = () => (
	<Page>
		<Title>Infrastructure</Title>
		<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4">
			{Array.from({ length: 3 }, (_, i) => (
				<StackCard key={i}>
					<div className="flex items-center gap-3">
						<Skeleton className="size-10" />
						<div className="flex flex-1 flex-col gap-2">
							<Skeleton className="h-4 w-32" />
							<Skeleton className="h-3 w-24" />
						</div>
					</div>
					<Skeleton className="mt-6 h-8 w-full" />
				</StackCard>
			))}
		</div>
	</Page>
);

export const SettingsSkeleton = () => (
	<Page className="mx-0 max-w-[1200px]">
		<div className="flex flex-col gap-2.5 py-1">
			<Skeleton className="h-5 w-36" />
			<Skeleton className="h-3.5 w-72 max-w-full" />
		</div>
		<ListLoader rows={5} />
	</Page>
);

export const ProjectSkeleton = () => (
	<div
		aria-busy="true"
		aria-label="Loading"
		className="flex min-h-0 min-w-0 flex-1 flex-wrap content-center items-center justify-center gap-10 overflow-hidden bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_12%,transparent)_1px,transparent_1px)] bg-size-[22px_22px] p-6"
	>
		{Array.from({ length: 6 }, (_, i) => (
			<div
				key={i}
				className={cn(
					"app-sheet flex h-[86px] w-60 flex-none flex-col justify-between p-3.5",
					i > 2 && "max-md:hidden",
				)}
			>
				<div className="flex items-center gap-3">
					<Skeleton className="size-6" />
					<Skeleton className="h-4 w-28" />
				</div>
				<Skeleton className="h-3 w-36" />
			</div>
		))}
	</div>
);

export const AppSkeleton = () => (
	<div className="flex h-dvh flex-col overflow-hidden bg-sidebar">
		<div className="flex h-14 flex-none items-center px-4">
			<Skeleton className="h-10 w-56 max-md:w-10" />
		</div>
		<div className="flex min-h-0 flex-1">
			<div className="flex w-64 flex-none flex-col gap-3 px-4 py-4 max-md:hidden">
				{Array.from({ length: 4 }, (_, i) => (
					<Skeleton key={i} className="h-9" />
				))}
			</div>
			<div className="min-w-0 flex-1 overflow-hidden border-t border-border bg-background md:rounded-tl-xl md:border-l" />
		</div>
	</div>
);
