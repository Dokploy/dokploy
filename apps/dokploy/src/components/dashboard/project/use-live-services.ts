import {
	type Mutation,
	useMutationState,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "~/utils/api";
import {
	type CanvasService,
	getEnvironmentServices,
	isInQueue,
	isStillQueued,
} from "./services";

const PENDING_STATUS: Record<string, string> = {
	deploy: "running",
	redeploy: "running",
	rebuild: "running",
	start: "starting",
	stop: "stopping",
	reload: "restarting",
};

const QUEUED_ACTIONS = ["deploy", "redeploy"];
const QUEUE_REFRESH_MS = 3000;
const CANCEL_ACTIONS = ["cleanQueues", "cancelDeployment", "killBuild"];

/** Works for every button in the app, as tRPC keys a mutation by its path: [["redis", "stop"]]. */
const readAction = ({
	options,
	state,
}: Pick<Mutation, "options" | "state">) => {
	const [type, action] = (options.mutationKey?.[0] ?? []) as string[];
	const id = (state.variables as Record<string, unknown> | undefined)?.[
		`${type}Id`
	];
	return type && action && typeof id === "string"
		? { type, action, id }
		: undefined;
};

type Held = {
	status: string;
	since: number;
	/** What the service looked like when its deploy was queued; the server reports that until a worker picks it up. */
	queued?: Pick<CanvasService, "status" | "latestDeploymentAt">;
};

/** The services of an environment, showing an action from the moment it is clicked instead of on the next poll. */
export const useLiveServices = (environmentId: string) => {
	const utils = api.useUtils();
	const queryClient = useQueryClient();
	/** Finished requests whose result hasn't been fetched yet. */
	const [held, setHeld] = useState<Record<string, Held>>({});
	const pending = useMutationState({
		filters: { status: "pending" },
		select: (mutation) => readAction(mutation as Mutation),
	});
	const { data: environment, dataUpdatedAt } = api.environment.one.useQuery(
		{ environmentId },
		{
			enabled: !!environmentId,
			refetchInterval: ({ state }) =>
				Object.keys(held).length > 0 ||
				getEnvironmentServices(state.data).some((s) => s.status === "running")
					? 1000
					: 5000,
		},
	);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: queue, dataUpdatedAt: queueUpdatedAt } =
		api.deployment.queueList.useQuery(undefined, {
			enabled:
				isCloud === false &&
				!!permissions?.deployment.read &&
				Object.values(held).some(({ queued }) => queued),
			refetchInterval: QUEUE_REFRESH_MS,
		});
	const fetched = useMemo(
		() => getEnvironmentServices(environment),
		[environment],
	);
	const fetchedRef = useRef(fetched);
	fetchedRef.current = fetched;

	useEffect(
		() =>
			queryClient.getMutationCache().subscribe((event) => {
				if (event.type !== "updated") return;
				const outcome = event.action.type;
				if (outcome !== "success" && outcome !== "error") return;
				const target = readAction(event.mutation as Mutation);
				if (!target) return;
				const { id, type, action } = target;
				const service = fetchedRef.current.find((s) => s.id === id);
				const status = PENDING_STATUS[action];
				if (!service || (!status && !CANCEL_ACTIONS.includes(action))) return;

				setHeld(({ [id]: _, ...rest }) => {
					if (outcome === "error" || !status) return rest;
					// Databases deploy within the request, the others only join the queue.
					const isQueued =
						QUEUED_ACTIONS.includes(action) &&
						(type === "application" || type === "compose");
					return {
						...rest,
						[id]: {
							status,
							since: Date.now(),
							queued: isQueued ? service : undefined,
						},
					};
				});
				utils.environment.one.invalidate({ environmentId });
			}),
		[queryClient, utils, environmentId],
	);

	useEffect(() => {
		setHeld((current) => {
			const waiting = Object.entries(current).filter(
				([id, { since, queued }]) => {
					if (!queued) return dataUpdatedAt < since;
					const isWaiting = isStillQueued(
						queued,
						fetched.find((s) => s.id === id),
					);
					if (!queue || queueUpdatedAt < since + QUEUE_REFRESH_MS) {
						return isWaiting;
					}
					return isWaiting && isInQueue(queue, id);
				},
			);
			return waiting.length === Object.keys(current).length
				? current
				: Object.fromEntries(waiting);
		});
	}, [fetched, dataUpdatedAt, queue, queueUpdatedAt]);

	const services = useMemo(() => {
		const statuses = new Map(
			Object.entries(held).map(([id, { status }]) => [id, status]),
		);
		for (const action of pending) {
			const status = action && PENDING_STATUS[action.action];
			if (status) statuses.set(action.id, status);
		}
		return statuses.size === 0
			? fetched
			: fetched.map((service) => {
					const status = statuses.get(service.id);
					return status ? { ...service, status } : service;
				});
	}, [fetched, held, pending]);

	return { environment, services };
};
