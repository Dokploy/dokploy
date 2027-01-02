import { Trash2, Vault } from "lucide-react";
import { toast } from "sonner";
import { vaultProviderIcons } from "~/components/icons/vault-provider-icons";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { api } from "~/utils/api";
import { HandleVaultProvider, providerLabels } from "./handle-vault-provider";

export const ShowVaultProviders = () => {
	const { mutateAsync, isPending: isRemoving } =
		api.vaultProvider.remove.useMutation();
	const { data, isPending, refetch } = api.vaultProvider.all.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();

	if (isPending) return <ListLoader />;

	const syntax = (
		<code className="font-mono text-foreground">
			{"${{vault.<name>.<secret>}}"}
		</code>
	);

	if (!data?.length) {
		return (
			<StackedCard title="Providers" className="p-0">
				<EmptyState
					icon={Vault}
					title="No secrets providers yet"
					description={
						<>
							Connect a secrets manager and reference it from env vars with{" "}
							{syntax}.
						</>
					}
					action={permissions?.vaultProvider.create && <HandleVaultProvider />}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<p className="text-xs text-muted-foreground">
					Reference secrets in env vars with {syntax}.
				</p>
				{permissions?.vaultProvider.create && <HandleVaultProvider />}
			</div>
			<RowList>
				{data.map((provider) => {
					const ProviderIcon = vaultProviderIcons[provider.providerType];
					const assigned = provider.assignments.length;
					return (
						<Row
							key={provider.vaultProviderId}
							title={
								<>
									<ProviderIcon className="size-4 shrink-0" />
									<span className="truncate">{provider.name}</span>
								</>
							}
							meta={`${providerLabels[provider.providerType]} · \${{vault.${provider.name}.…}}`}
							status={
								assigned === 0 ? (
									<StatusPill tone="warning">Not assigned</StatusPill>
								) : (
									<span className="shrink-0 text-xs text-muted-foreground">
										{assigned} {assigned === 1 ? "project" : "projects"}
									</span>
								)
							}
							actions={
								<>
									{permissions?.vaultProvider.update && (
										<HandleVaultProvider
											vaultProviderId={provider.vaultProviderId}
										/>
									)}
									{permissions?.vaultProvider.delete && (
										<DialogAction
											title="Delete secrets provider"
											description={`Delete ${provider.name}? Deployments that reference it will fail.`}
											type="destructive"
											onClick={async () => {
												await mutateAsync({
													vaultProviderId: provider.vaultProviderId,
												})
													.then(() => {
														toast.success("Secrets provider deleted");
														refetch();
													})
													.catch(() => {
														toast.error("Error deleting the secrets provider");
													});
											}}
										>
											<Button
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground hover:text-destructive"
												aria-label="Delete"
												isLoading={isRemoving}
											>
												<Trash2 className="size-3.5" />
											</Button>
										</DialogAction>
									)}
								</>
							}
						/>
					);
				})}
			</RowList>
		</div>
	);
};
