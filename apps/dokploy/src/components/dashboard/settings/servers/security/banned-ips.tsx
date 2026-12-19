import { useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	LIST_ROW,
	LIST_TD,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";
import { EmptyRow, SearchInput, Section } from "./section-header";

const MANUAL_JAIL = "dokploy-manual";
const ipSchema = z.union([z.ipv4(), z.ipv6()]);

interface Ban {
	ip: string;
	jail: string;
	bannedAt: string | null;
	expiresAt: string | null;
	permanent: boolean;
}

interface Props {
	serverId: string;
	bans: Ban[];
	panelIps: string[];
	canBanManually: boolean;
	canEdit: boolean;
	onChange: () => Promise<unknown>;
}

export const BannedIps = ({
	serverId,
	bans,
	panelIps,
	canBanManually,
	canEdit,
	onChange,
}: Props) => {
	const [search, setSearch] = useState("");
	const [ipToBan, setIpToBan] = useState("");
	const banIp = api.serverSecurity.banIp.useMutation();
	const unbanIp = api.serverSecurity.unbanIp.useMutation();

	const filtered = useMemo(() => {
		const term = search.trim().toLowerCase();
		const sorted = [...bans].sort((a, b) =>
			(b.bannedAt ?? "").localeCompare(a.bannedAt ?? ""),
		);
		return term
			? sorted.filter((ban) => ban.ip.includes(term) || ban.jail.includes(term))
			: sorted;
	}, [bans, search]);

	const trimmedIp = ipToBan.trim();
	const ipError = !trimmedIp
		? null
		: !ipSchema.safeParse(trimmedIp).success
			? "Enter a valid IPv4 or IPv6 address"
			: panelIps.includes(trimmedIp)
				? "This is the Dokploy panel IP"
				: null;

	const handleBan = async () => {
		try {
			await banIp.mutateAsync({ serverId, ip: trimmedIp });
			toast.success(`${trimmedIp} banned permanently`);
			setIpToBan("");
			await onChange();
		} catch (err) {
			toast.error((err as Error).message);
		}
	};

	return (
		<Section
			title={`Banned IPs (${bans.length})`}
			actions={
				<>
					{bans.length > 0 && (
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder="Search by IP or jail"
							className="w-48"
						/>
					)}
					<Input
						placeholder="IP to ban, e.g. 203.0.113.10"
						className="h-8 w-56 font-mono text-xs"
						value={ipToBan}
						disabled={!canEdit || !canBanManually}
						onChange={(e) => setIpToBan(e.target.value)}
					/>
					<DialogAction
						type="destructive"
						title="Ban IP permanently"
						description={`${trimmedIp} will be blocked on every port of this server until you unban it.`}
						onClick={handleBan}
					>
						<Button
							variant="destructive"
							size="sm"
							className="h-8"
							disabled={!canEdit || !trimmedIp || !!ipError || !canBanManually}
							isLoading={banIp.isPending}
						>
							Ban IP
						</Button>
					</DialogAction>
				</>
			}
		>
			{(ipError || !canBanManually) && (
				<p
					className={
						ipError
							? "text-right text-xs text-destructive"
							: "text-right text-xs text-muted-foreground"
					}
				>
					{ipError ?? "Save the configuration above to enable manual bans."}
				</p>
			)}
			<div className="max-h-[420px] overflow-y-auto rounded-lg">
				<ListTable
					columns={["IP address", "Source", "Banned at", "Expires", ""]}
				>
					{filtered.length === 0 ? (
						<EmptyRow colSpan={5}>
							{bans.length === 0 ? "No banned IPs" : "No matches"}
						</EmptyRow>
					) : (
						filtered.map((ban) => (
							<tr key={`${ban.jail}-${ban.ip}`} className={LIST_ROW}>
								<td className={`${LIST_TD} font-mono text-xs`}>{ban.ip}</td>
								<td className={LIST_TD}>
									<StatusPill>
										{ban.jail === MANUAL_JAIL ? "Manual" : ban.jail}
									</StatusPill>
								</td>
								<td
									className={`${LIST_TD} text-xs tabular-nums text-muted-foreground`}
								>
									{ban.bannedAt ?? "-"}
								</td>
								<td
									className={`${LIST_TD} text-xs tabular-nums text-muted-foreground`}
								>
									{ban.permanent ? (
										<StatusPill tone="error">Permanent</StatusPill>
									) : (
										(ban.expiresAt ?? "-")
									)}
								</td>
								<td className={`${LIST_TD} text-right`}>
									<DialogAction
										title="Unban IP"
										description={`Remove ${ban.ip} from the ${ban.jail} jail?`}
										type="default"
										onClick={async () => {
											try {
												await unbanIp.mutateAsync({
													serverId,
													jail: ban.jail,
													ip: ban.ip,
												});
												toast.success(`${ban.ip} unbanned`);
												await onChange();
											} catch (err) {
												toast.error((err as Error).message);
											}
										}}
									>
										<Button
											variant="outline"
											size="xs"
											disabled={!canEdit || unbanIp.isPending}
										>
											Unban
										</Button>
									</DialogAction>
								</td>
							</tr>
						))
					)}
				</ListTable>
			</div>
			<p className="text-xs text-muted-foreground">
				Times are shown in the server's timezone. IPs banned manually are
				blocked on every port until you unban them.
			</p>
		</Section>
	);
};
