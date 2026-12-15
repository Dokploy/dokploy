import { FileText, Folder, Loader2 } from "lucide-react";
import React from "react";
import { AlertBlock } from "~/components/shared/alert-block";
import { Tree } from "~/components/ui/file-tree";
import { api } from "~/utils/api";
import { ShowTraefikFile } from "./show-traefik-file";

interface Props {
	serverId?: string;
}
export const ShowTraefikSystem = ({ serverId }: Props) => {
	const [file, setFile] = React.useState<null | string>(null);

	const {
		data: directories,
		isLoading,
		error,
		isError,
	} = api.settings.readDirectories.useQuery(
		{
			serverId,
		},
		{
			retry: 2,
		},
	);

	return (
		<div className="flex w-full flex-col gap-3">
			<p className="text-xs text-v2-muted">
				<code className="text-v2-text">/etc/dokploy/traefik</code> · Invalid
				config can take Traefik down and make your apps unreachable.
			</p>
			{isError && <AlertBlock type="error">{error?.message}</AlertBlock>}
			{isLoading ? (
				<div className="flex h-64 items-center justify-center gap-2 rounded-lg border border-v2-line-2 text-sm text-v2-muted">
					<Loader2 className="size-4 animate-spin" />
					Loading files
				</div>
			) : directories?.length === 0 ? (
				<p className="rounded-lg border border-v2-line-2 px-4 py-10 text-center text-sm text-v2-muted">
					No configuration files on this server yet.
				</p>
			) : directories?.length ? (
				<div className="flex min-h-[640px] flex-col overflow-hidden rounded-lg border border-v2-line-2 lg:flex-row">
					<Tree
						data={directories}
						className="w-full shrink-0 border-b border-v2-line lg:w-64 lg:border-r lg:border-b-0"
						onSelectChange={(item) => setFile(item?.id || null)}
						folderIcon={Folder}
						itemIcon={FileText}
					/>
					<div className="min-w-0 flex-1">
						{file ? (
							<ShowTraefikFile path={file} serverId={serverId} />
						) : (
							<p className="flex h-full min-h-64 items-center justify-center text-sm text-v2-muted">
								Select a file to edit it.
							</p>
						)}
					</div>
				</div>
			) : null}
		</div>
	);
};
