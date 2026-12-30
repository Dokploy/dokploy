import { useMemo, useSyncExternalStore } from "react";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { api } from "~/utils/api";
import { ServiceTypesCard } from "./overview-cards";
import { getHealth, getProjectServices } from "./project-services";
import { ProjectsStats } from "./projects-stats";
import { RecentDeployments } from "./recent-deployments";
import { useHomeRefresh } from "./use-home-refresh";

const GREETINGS = {
	morning: [
		{ hello: "Hey", message: "Good Morning!" },
		{ hello: "Hello", message: "Rise and shine!" },
		{ hello: "Hi", message: "Ready to ship?" },
		{ hello: "Hey", message: "Welcome back!" },
	],
	afternoon: [
		{ hello: "Hey", message: "Good Afternoon!" },
		{ hello: "Hello", message: "How's it going?" },
		{ hello: "Hey", message: "What's cooking?" },
		{ hello: "Hi", message: "Welcome back!" },
	],
	evening: [
		{ hello: "Hey", message: "Good Evening!" },
		{ hello: "Hello", message: "How's it going?" },
		{ hello: "Hey", message: "Still shipping?" },
		{ hello: "Hi", message: "Welcome back!" },
	],
	night: [
		{ hello: "Hey", message: "Working late?" },
		{ hello: "Hello", message: "Still shipping?" },
		{ hello: "Hi", message: "Welcome back!" },
	],
};

const getPeriod = (hour: number): keyof typeof GREETINGS => {
	if (hour >= 5 && hour < 12) return "morning";
	if (hour >= 12 && hour < 17) return "afternoon";
	if (hour >= 17 && hour < 22) return "evening";
	return "night";
};

// Picked once per page load so the greeting doesn't change on every render.
const greetingSeed = Math.random();

const getGreeting = () => {
	const options = GREETINGS[getPeriod(new Date().getHours())];
	return options[Math.floor(greetingSeed * options.length)];
};

const subscribeToMinute = (onChange: () => void) => {
	const id = setInterval(onChange, 60_000);
	return () => clearInterval(id);
};

// The server doesn't know the visitor's timezone, so it renders no greeting.
const useGreeting = () =>
	useSyncExternalStore(subscribeToMinute, getGreeting, () => null);

export const DashboardHome = () => {
	const refetchInterval = useHomeRefresh();
	const { data: projects } = api.project.all.useQuery(undefined, {
		refetchInterval,
	});
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const greeting = useGreeting();
	const firstName = auth?.user?.firstName?.trim();

	const rows = useMemo(
		() =>
			(projects ?? []).map((project) => {
				const services = getProjectServices(project);
				return { project, services, health: getHealth(services) };
			}),
		[projects],
	);

	return (
		<div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 pt-6 pb-10 sm:px-6">
			<div className="flex items-center gap-3 sm:gap-4">
				<h1 className="flex h-10 min-w-0 flex-1 flex-col justify-center text-base/5 text-muted-foreground lg:block lg:h-8 lg:truncate lg:text-2xl/8 lg:font-semibold lg:tracking-[-0.02em] lg:text-foreground">
					{greeting && auth && (
						<>
							<span className="truncate">
								{greeting.hello} {firstName || "there"},
							</span>{" "}
							<span className="truncate">{greeting.message}</span>
						</>
					)}
				</h1>
				{permissions?.project.create && <HandleProject />}
			</div>

			<ProjectsStats rows={rows} />

			<ServiceTypesCard projects={projects ?? []} />

			<RecentDeployments />
		</div>
	);
};
