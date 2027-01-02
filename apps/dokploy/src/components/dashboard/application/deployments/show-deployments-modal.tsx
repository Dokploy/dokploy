import { Eye } from "lucide-react";
import { Slot } from "radix-ui";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { StackedPanel } from "./show-deployment";
import { ShowDeployments } from "./show-deployments";

interface Props {
	id: string;
	type:
		| "application"
		| "compose"
		| "schedule"
		| "server"
		| "backup"
		| "previewDeployment"
		| "volumeBackup";
	title?: string;
	serverId?: string;
	refreshToken?: string;
	children?: React.ReactNode;
}

const TITLES: Record<Props["type"], string> = {
	application: "Deployments",
	compose: "Deployments",
	schedule: "Schedule runs",
	server: "Deployments",
	backup: "Backup runs",
	previewDeployment: "Preview deployments",
	volumeBackup: "Volume backup runs",
};

export const ShowDeploymentsModal = ({
	id,
	type,
	title,
	serverId,
	refreshToken,
	children,
}: Props) => {
	const [isOpen, setIsOpen] = useState(false);
	return (
		<>
			<Slot.Root onClick={() => setIsOpen(true)}>
				{children ?? (
					<Button size="sm" variant="outline">
						<Eye />
						View logs
					</Button>
				)}
			</Slot.Root>
			{isOpen && (
				<StackedPanel
					title={title ?? TITLES[type]}
					onClose={() => setIsOpen(false)}
				>
					<ShowDeployments
						id={id}
						type={type}
						serverId={serverId}
						refreshToken={refreshToken}
					/>
				</StackedPanel>
			)}
		</>
	);
};
