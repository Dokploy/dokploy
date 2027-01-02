import { formatDistanceToNow } from "date-fns";
import { StatusPill } from "~/components/shared/list-states";

type SandboxStatus = "creating" | "running" | "killed" | "error";

const tones: Record<SandboxStatus, "success" | "warning" | "muted" | "error"> =
	{
		running: "success",
		creating: "warning",
		killed: "muted",
		error: "error",
	};

export const SandboxStatusBadge = ({ status }: { status: SandboxStatus }) => (
	<StatusPill tone={tones[status]}>{status}</StatusPill>
);

export const formatExpiresIn = (expiresAt: Date | null, status: string) => {
	if (status !== "running" || !expiresAt) return "—";
	if (expiresAt.getTime() <= Date.now()) return "expired";
	return formatDistanceToNow(expiresAt, { addSuffix: true });
};
