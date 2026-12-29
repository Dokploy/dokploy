import { Trash2, Waypoints } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { HandleRedirect } from "./handle-redirect";

interface Props {
	applicationId: string;
}

export const ShowRedirects = ({ applicationId }: Props) => {
	const { data, refetch, isPending } = api.application.one.useQuery(
		{
			applicationId,
		},
		{ enabled: !!applicationId },
	);

	const { mutateAsync: deleteRedirect, isPending: isRemoving } =
		api.redirects.delete.useMutation();

	const utils = api.useUtils();

	const addButton = (
		<HandleRedirect applicationId={applicationId}>Add redirect</HandleRedirect>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Redirects</CardTitle>
				{!!data?.redirects.length && addButton}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{isPending ? (
					<ListLoader rows={2} />
				) : !data?.redirects.length ? (
					<EmptyState
						icon={Waypoints}
						title="No redirects"
						description="Send requests that match a pattern to another URL."
						action={addButton}
					/>
				) : (
					<div className="overflow-hidden rounded-lg border border-border">
						{data?.redirects.map((redirect) => (
							<div
								key={redirect.redirectId}
								className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0"
							>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span
										className="truncate font-mono text-sm"
										title={`${redirect.regex} → ${redirect.replacement}`}
									>
										{redirect.regex} → {redirect.replacement}
									</span>
									<span className="truncate text-xs text-muted-foreground">
										{redirect.permanent ? "Permanent" : "Temporary"}
									</span>
								</div>
								<div className="flex shrink-0 items-center gap-0.5">
									<HandleRedirect
										redirectId={redirect.redirectId}
										applicationId={applicationId}
									/>
									<DialogAction
										title="Delete redirect"
										description={`Requests matching ${redirect.regex} will no longer be redirected.`}
										type="destructive"
										onClick={async () => {
											await deleteRedirect({
												redirectId: redirect.redirectId,
											})
												.then(() => {
													refetch();
													utils.application.readTraefikConfig.invalidate({
														applicationId,
													});
													toast.success("Redirect deleted");
												})
												.catch(() => {
													toast.error("Error deleting redirect");
												});
										}}
									>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Delete redirect"
											isLoading={isRemoving}
										>
											<Trash2 className="size-3.5" />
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
