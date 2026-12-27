import copy from "copy-to-clipboard";
import { Clipboard, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { HandleSecurity } from "./handle-security";

interface Props {
	applicationId: string;
}

export const ShowSecurity = ({ applicationId }: Props) => {
	const { data, refetch, isPending } = api.application.one.useQuery(
		{
			applicationId,
		},
		{ enabled: !!applicationId },
	);

	const { mutateAsync: deleteSecurity, isPending: isRemoving } =
		api.security.delete.useMutation();

	const utils = api.useUtils();
	const addButton = (
		<HandleSecurity applicationId={applicationId}>Add rule</HandleSecurity>
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Password protection</CardTitle>
				{!!data?.security.length && addButton}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{isPending ? (
					<ListLoader rows={2} />
				) : !data?.security.length ? (
					<EmptyState
						icon={ShieldCheck}
						title="No basic auth rules"
						description="Ask for a username and password before anyone reaches the app."
						action={addButton}
					/>
				) : (
					<div className="overflow-hidden rounded-lg border border-border">
						{data?.security.map((security) => (
							<div
								key={security.securityId}
								className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0"
							>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span className="truncate font-mono text-sm">
										{security.username}
									</span>
									<span className="truncate text-xs text-muted-foreground">
										Basic auth
									</span>
								</div>
								<div className="flex shrink-0 items-center gap-0.5">
									<Button
										variant="ghost"
										size="icon-sm"
										className="text-muted-foreground"
										aria-label="Copy password"
										onClick={() => {
											copy(security.password);
											toast.success("Password copied");
										}}
									>
										<Clipboard className="size-3.5" />
									</Button>
									<HandleSecurity
										securityId={security.securityId}
										applicationId={applicationId}
									/>
									<DialogAction
										title="Delete rule"
										description={`${security.username} will no longer be able to sign in.`}
										type="destructive"
										onClick={async () => {
											await deleteSecurity({
												securityId: security.securityId,
											})
												.then(() => {
													refetch();
													utils.application.readTraefikConfig.invalidate({
														applicationId,
													});
													toast.success("Rule deleted");
												})
												.catch(() => {
													toast.error("Error deleting rule");
												});
										}}
									>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground hover:text-destructive"
											aria-label="Delete rule"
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
