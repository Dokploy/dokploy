import { HardDrive, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import type { ServiceType } from "../show-resources";
import { AddVolumes } from "./add-volumes";
import { UpdateVolume } from "./update-volume";

interface Props {
	id: string;
	type: ServiceType | "compose";
}

export const ShowVolumes = ({ id, type }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canRead = permissions?.volume.read ?? false;
	const canCreate = permissions?.volume.create ?? false;
	const canDelete = permissions?.volume.delete ?? false;

	if (!canRead) return null;

	const queryMap = {
		application: () =>
			api.application.one.useQuery({ applicationId: id }, { enabled: !!id }),
		compose: () =>
			api.compose.one.useQuery({ composeId: id }, { enabled: !!id }),
		libsql: () => api.libsql.one.useQuery({ libsqlId: id }, { enabled: !!id }),
		mariadb: () =>
			api.mariadb.one.useQuery({ mariadbId: id }, { enabled: !!id }),
		mongo: () => api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id }),
		mysql: () => api.mysql.one.useQuery({ mysqlId: id }, { enabled: !!id }),
		postgres: () =>
			api.postgres.one.useQuery({ postgresId: id }, { enabled: !!id }),
		redis: () => api.redis.one.useQuery({ redisId: id }, { enabled: !!id }),
	};
	const { data, refetch } = queryMap[type]
		? queryMap[type]()
		: api.mongo.one.useQuery({ mongoId: id }, { enabled: !!id });
	const { mutateAsync: deleteVolume, isPending: isRemoving } =
		api.mounts.remove.useMutation();

	const addButton = canCreate && (
		<AddVolumes serviceId={id} refetch={refetch} serviceType={type} />
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Volumes</CardTitle>
				{!!data?.mounts.length && addButton}
			</CardHeader>
			<CardContent>
				{!data ? (
					<ListLoader rows={1} />
				) : !data.mounts.length ? (
					<EmptyState
						icon={HardDrive}
						title="No volumes"
						description="Persist data across deploys with a volume, bind mount or file."
						action={addButton}
					/>
				) : (
					<RowList>
						{data.mounts.map((mount) => (
							<Row
								key={mount.mountId}
								title={
									<>
										<span className="truncate font-mono text-[13px]">
											{mount.mountPath}
										</span>
										<span className="shrink-0 text-xs font-normal text-muted-foreground">
											{mount.type}
										</span>
									</>
								}
								meta={
									<span className="font-mono">
										{mount.type === "volume"
											? mount.volumeName
											: mount.type === "bind"
												? mount.hostPath
												: mount.filePath}
									</span>
								}
								actions={
									<>
										{canCreate && (
											<UpdateVolume
												mountId={mount.mountId}
												type={mount.type}
												refetch={refetch}
												serviceType={type}
											/>
										)}
										{canDelete && (
											<DialogAction
												title="Delete volume"
												description={`${mount.mountPath} will be unmounted on the next deploy. The data itself is not deleted.`}
												type="destructive"
												onClick={async () => {
													await deleteVolume({ mountId: mount.mountId })
														.then(() => {
															refetch();
															toast.success("Volume deleted");
														})
														.catch(() => {
															toast.error("Error deleting volume");
														});
												}}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground hover:text-destructive"
													aria-label="Delete volume"
													isLoading={isRemoving}
												>
													<Trash2 className="size-3.5" />
												</Button>
											</DialogAction>
										)}
									</>
								}
							/>
						))}
					</RowList>
				)}
			</CardContent>
		</Card>
	);
};
