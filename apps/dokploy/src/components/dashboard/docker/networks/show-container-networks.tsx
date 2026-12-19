import { Network } from "lucide-react";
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

interface Network {
	IPAMConfig: unknown;
	Links: unknown;
	Aliases: string[] | null;
	MacAddress: string;
	NetworkID: string;
	EndpointID: string;
	Gateway: string;
	IPAddress: string;
	IPPrefixLen: number;
	IPv6Gateway: string;
	GlobalIPv6Address: string;
	GlobalIPv6PrefixLen: number;
	DriverOpts: unknown;
}

export const ShowContainerNetworks = ({ containerId, serverId }: Props) => {
	const { data } = api.docker.getConfig.useQuery(
		{
			containerId,
			serverId,
		},
		{
			enabled: !!containerId,
		},
	);

	const networks: Record<string, Network> =
		data?.NetworkSettings?.Networks ?? {};
	const entries = Object.entries(networks);

	return (
		<Dialog>
			<DialogTrigger asChild>
				<DropdownMenuItem
					className="w-full cursor-pointer"
					onSelect={(e) => e.preventDefault()}
				>
					<Network className="text-muted-foreground" />
					Networks
				</DropdownMenuItem>
			</DialogTrigger>
			<DialogContent className="sm:max-w-2xl">
				<DialogHeader>
					<DialogTitle>Networks</DialogTitle>
				</DialogHeader>
				{entries.length === 0 ? (
					<p className="py-6 text-center text-sm text-muted-foreground">
						No networks for this container.
					</p>
				) : (
					<div className="max-h-[60vh] overflow-y-auto">
						<RowList>
							{entries.map(([name, network]) => (
								<Row
									key={name}
									title={<span className="truncate font-mono">{name}</span>}
									meta={
										<span className="font-mono">
											{[
												network.IPAddress &&
													`${network.IPAddress}/${network.IPPrefixLen}`,
												network.Gateway && `gw ${network.Gateway}`,
												network.MacAddress,
											]
												.filter(Boolean)
												.join(" · ")}
										</span>
									}
									status={
										network.Aliases?.length ? (
											<span
												className="max-w-48 shrink-0 truncate text-xs text-muted-foreground"
												title={network.Aliases.join(", ")}
											>
												{network.Aliases.join(", ")}
											</span>
										) : null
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
