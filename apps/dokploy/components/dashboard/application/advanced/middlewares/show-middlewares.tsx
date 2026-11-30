import { Layers, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "@/components/shared/dialog-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { api } from "@/utils/api";
import { HandleMiddleware } from "./handle-middleware";
import { middlewareDefinitions } from "./middleware-fields";

interface Props {
	applicationId: string;
}

export const ShowMiddlewares = ({ applicationId }: Props) => {
	const { data, refetch } = api.application.one.useQuery(
		{ applicationId },
		{ enabled: !!applicationId },
	);
	const { mutateAsync: deleteMiddleware, isPending: isRemoving } =
		api.middleware.delete.useMutation();
	const utils = api.useUtils();

	const middlewares = data?.middlewares ?? [];

	return (
		<Card className="bg-background">
			<CardHeader className="flex flex-row justify-between flex-wrap gap-4">
				<div>
					<CardTitle className="text-xl">Middlewares</CardTitle>
					<CardDescription>
						Add Traefik middlewares like rate limits, IP allow lists or headers
						to every domain of this application
					</CardDescription>
				</div>
				{middlewares.length > 0 && (
					<HandleMiddleware applicationId={applicationId}>
						Add Middleware
					</HandleMiddleware>
				)}
			</CardHeader>
			<CardContent className="flex flex-col gap-4">
				{middlewares.length === 0 ? (
					<div className="flex w-full flex-col items-center justify-center gap-3 pt-10">
						<Layers className="size-8 text-muted-foreground" />
						<span className="text-base text-muted-foreground">
							No middlewares configured
						</span>
						<HandleMiddleware applicationId={applicationId}>
							Add Middleware
						</HandleMiddleware>
					</div>
				) : (
					<div className="flex flex-col gap-4 pt-2">
						{middlewares.map((middleware) => (
							<div
								key={middleware.middlewareId}
								className="flex w-full flex-col sm:flex-row sm:items-center justify-between gap-4 border rounded-lg p-4"
							>
								<div className="flex flex-col gap-1">
									<div className="flex items-center gap-2">
										<span className="font-medium">{middleware.name}</span>
										<Badge variant="secondary">
											{middlewareDefinitions[middleware.type]?.label ??
												middleware.type}
										</Badge>
									</div>
									<span className="text-sm text-muted-foreground">
										{middlewareDefinitions[middleware.type]?.description}
									</span>
								</div>
								<div className="flex flex-row gap-4">
									<HandleMiddleware
										applicationId={applicationId}
										middleware={middleware}
									/>
									<DialogAction
										title="Delete Middleware"
										description="Are you sure you want to delete this middleware?"
										type="destructive"
										onClick={async () => {
											await deleteMiddleware({
												middlewareId: middleware.middlewareId,
											})
												.then(() => {
													refetch();
													utils.application.readTraefikConfig.invalidate({
														applicationId,
													});
													toast.success("Middleware deleted");
												})
												.catch(() => {
													toast.error("Error deleting the middleware");
												});
										}}
									>
										<Button
											variant="ghost"
											size="icon"
											className="group hover:bg-red-500/10"
											isLoading={isRemoving}
										>
											<Trash2 className="size-4 text-primary group-hover:text-red-500" />
										</Button>
									</DialogAction>
								</div>
							</div>
						))}
					</div>
				)}
			</CardContent>
		</Card>
	);
};
