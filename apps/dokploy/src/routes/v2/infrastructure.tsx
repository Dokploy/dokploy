import { createFileRoute } from "@tanstack/react-router";
import { Infrastructure } from "~/components/v2/infrastructure/infrastructure";

export const Route = createFileRoute("/v2/infrastructure")({
	validateSearch: (
		search: Record<string, unknown>,
	): { serverId?: string; section?: string } => ({
		serverId: typeof search.serverId === "string" ? search.serverId : undefined,
		section: typeof search.section === "string" ? search.section : undefined,
	}),
	component: Infrastructure,
});
