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
