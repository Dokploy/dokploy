import { HardDrive } from "lucide-react";
import { Row, RowList } from "~/components/shared/list-states";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "~/components/ui/dialog";
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { api } from "~/utils/api";

interface Props {
	containerId: string;
	serverId?: string;
}

interface Mount {
	Type: string;
	Source: string;
	Destination: string;
	Mode: string;
	RW: boolean;
	Propagation: string;
	Name?: string;
	Driver?: string;
}

export const ShowContainerMounts = ({ containerId, serverId }: Props) => {
	const { data } = api.docker.getConfig.useQuery(
		{
			containerId,
			serverId,
		},
		{
			enabled: !!containerId,
		},
	);

	const mounts: Mount[] = data?.Mounts ?? [];

	return (
		<Dialog>
			<DialogTrigger asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => e.preventDefault()}
				>
					<HardDrive className="text-muted-foreground" />
					Mounts
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Mounts</DialogTitle>
				</DialogHeader>
				{mounts.length === 0 ? (
					<p className="py-6 text-center text-sm text-muted-foreground">
						No mounts for this container.
					</p>
				) : (
					<div className="max-h-[60vh] overflow-y-auto">
						<RowList>
							{mounts.map((mount) => (
								<Row
									key={`${mount.Source}-${mount.Destination}`}
									title={
										<>
											<span className="truncate font-mono">
												{mount.Destination}
											</span>
											<span className="shrink-0 text-xs font-normal text-muted-foreground">
												{mount.Type}
											</span>
										</>
									}
									meta={
										<span className="font-mono" title={mount.Source}>
											{mount.Name || mount.Source}
										</span>
									}
									status={
										<span className="shrink-0 text-xs text-muted-foreground">
											{mount.RW ? "read-write" : "read-only"}
										</span>
									}
								/>
							))}
						</RowList>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
};
