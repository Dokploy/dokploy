import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Row } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { api } from "~/utils/api";

const MAX_CONCURRENCY = 100;

interface Props {
	serverId?: string;
	label?: string;
}

export const BuildsConcurrency = ({ serverId, label }: Props) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();

	const serverQuery = api.server.one.useQuery(
		{ serverId: serverId ?? "" },
		{ enabled: !!serverId },
	);
	const webServerQuery = api.settings.getWebServerSettings.useQuery(undefined, {
		enabled: !serverId,
	});

	const current = serverId
		? serverQuery.data?.buildsConcurrency
		: webServerQuery.data?.buildsConcurrency;
	const refetch = serverId ? serverQuery.refetch : webServerQuery.refetch;

	const updateServer = api.server.updateBuildsConcurrency.useMutation();
	const updateWebServer = api.settings.updateBuildsConcurrency.useMutation();
	const isPending = serverId
		? updateServer.isPending
		: updateWebServer.isPending;

	const [value, setValue] = useState("1");

	useEffect(() => {
		if (current) {
			setValue(String(current));
		}
	}, [current]);

	if (isCloud) return null;

	const clamp = (n: number) => Math.min(MAX_CONCURRENCY, Math.max(1, n));

	const handleSave = async () => {
		const parsed = clamp(Number.parseInt(value, 10) || 1);
		setValue(String(parsed));
		try {
			if (serverId) {
				await updateServer.mutateAsync({ serverId, buildsConcurrency: parsed });
			} else {
				await updateWebServer.mutateAsync({ buildsConcurrency: parsed });
			}
			await refetch();
			toast.success("Builds concurrency updated");
		} catch {
			toast.error("Error updating builds concurrency");
		}
	};

	const hasChanges = Number(value) !== (current ?? 1);
	const name = label ?? serverQuery.data?.name ?? "Dokploy server";

	return (
		<Row
			title={<span className="truncate">{name}</span>}
			meta={
				serverId
					? (serverQuery.data?.ipAddress ?? "Remote server")
					: "Local host"
			}
			actions={
				<div className="flex items-center gap-2">
					<Input
						type="number"
						min={1}
						max={MAX_CONCURRENCY}
						value={value}
						onChange={(e) => setValue(e.target.value)}
						aria-label={`Concurrent builds for ${name}`}
						className="h-7 w-16 text-xs"
					/>
					<Button
						type="button"
						size="xs"
						variant={hasChanges ? "default" : "outline"}
						disabled={!hasChanges}
						onClick={handleSave}
						isLoading={isPending}
					>
						<Save />
						Save
					</Button>
				</div>
			}
		/>
	);
};
