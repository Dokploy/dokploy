import { Activity } from "lucide-react";
import { RedeployAgentButton } from "./redeploy-agent-button";

interface Props {
	serverId?: string;
}

export const SetupAgentNotice = ({ serverId }: Props) => (
	<div className="flex flex-col items-center justify-center gap-5 py-20 text-center">
		<div className="flex items-center justify-center size-16 rounded-full bg-muted">
			<Activity className="size-8 text-muted-foreground" />
		</div>
		<div className="flex flex-col items-center gap-1.5 max-w-md">
			<span className="text-lg font-medium">Monitoring is not set up</span>
			<span className="text-sm text-muted-foreground">
				Deploy the agent to start collecting server and container metrics.
			</span>
		</div>
		<RedeployAgentButton serverId={serverId} label="Deploy agent" />
	</div>
);
