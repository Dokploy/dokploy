import { Hammer } from "lucide-react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";

interface Props {
	id: string;
	type: "libsql" | "mariadb" | "mongo" | "mysql" | "postgres" | "redis";
}

export const RebuildDatabase = ({ id, type }: Props) => {
	const utils = api.useUtils();

	const mutationMap = {
		libsql: () => api.libsql.rebuild.useMutation(),
		mariadb: () => api.mariadb.rebuild.useMutation(),
		mongo: () => api.mongo.rebuild.useMutation(),
		mysql: () => api.mysql.rebuild.useMutation(),
		postgres: () => api.postgres.rebuild.useMutation(),
		redis: () => api.redis.rebuild.useMutation(),
	};

	const { mutateAsync, isPending } = mutationMap[type]();

	const handleRebuild = async () => {
		try {
			await mutateAsync({
				libsqlId: type === "libsql" ? id : "",
				mariadbId: type === "mariadb" ? id : "",
				mongoId: type === "mongo" ? id : "",
				mysqlId: type === "mysql" ? id : "",
				postgresId: type === "postgres" ? id : "",
				redisId: type === "redis" ? id : "",
			});
			toast.success("Database rebuilt successfully");
			await utils.invalidate();
		} catch (error) {
			toast.error("Error rebuilding database", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>Danger zone</CardTitle>
			</CardHeader>
			<CardContent>
				<div className="flex items-center justify-between gap-4 rounded-lg border border-destructive/25 px-4 py-3">
					<div className="flex min-w-0 flex-col gap-0.5">
						<span className="text-sm font-medium">Rebuild database</span>
						<span className="text-xs text-muted-foreground">
							Deletes all data and volumes and starts from a clean state.
						</span>
					</div>
					<AlertDialog>
						<AlertDialogTrigger asChild>
							<Button
								size="xs"
								variant="outline"
								isLoading={isPending}
								className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
							>
								<Hammer />
								Rebuild
							</Button>
						</AlertDialogTrigger>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Rebuild database?</AlertDialogTitle>
								<AlertDialogDescription>
									Stops the service, deletes all its data and volumes and starts
									it again from a clean state. This cannot be undone.
								</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel>Cancel</AlertDialogCancel>
								<AlertDialogAction
									onClick={handleRebuild}
									disabled={isPending}
									variant="destructive"
								>
									Rebuild
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				</div>
			</CardContent>
		</Card>
	);
};
