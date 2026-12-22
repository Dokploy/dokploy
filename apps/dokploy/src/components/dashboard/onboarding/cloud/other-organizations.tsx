import { ArrowRightLeft, Check } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { authClient } from "~/lib/auth-client";
import { api } from "~/utils/api";

export const OtherOrganizations = () => {
	const [pending, setPending] = useState<string | null>(null);
	const { data: organizations } = api.organization.all.useQuery();
	const { data: activeOrganization } = api.organization.active.useQuery();
	const { data: invitations } = api.user.getInvitations.useQuery();
	const { mutateAsync: setDefault } = api.organization.setDefault.useMutation();

	const others =
		organizations?.filter((org) => org.id !== activeOrganization?.id) ?? [];
	if (others.length === 0 && !invitations?.length) return null;

	// Every Cloud signup gets its own default organization, so without this an
	// invited user would land back on this screen at every login.
	const switchTo = async (organizationId: string) => {
		await setDefault({ organizationId });
		await authClient.organization.setActive({ organizationId });
		window.location.reload();
	};

	const accept = async (invitationId: string, organizationId: string) => {
		setPending(invitationId);
		const { error } = await authClient.organization.acceptInvitation({
			invitationId,
		});
		if (error) {
			toast.error(error.message || "Error accepting invitation");
			setPending(null);
			return;
		}
		await switchTo(organizationId);
	};

	return (
		<div className="flex flex-col gap-2.5 border-t border-border pt-5">
			<span className="text-xs font-medium text-muted-foreground">
				Other organizations
			</span>
			<ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
				{invitations?.map((invitation) => (
					<li
						key={invitation.id}
						className="flex items-center justify-between gap-4 px-3.5 py-2.5"
					>
						<div className="flex flex-col">
							<span className="text-sm font-medium text-foreground">
								{invitation.organization?.name}
							</span>
							<span className="text-xs text-muted-foreground">
								Invitation · {invitation.role}
							</span>
						</div>
						<Button
							size="sm"
							isLoading={pending === invitation.id}
							disabled={pending !== null}
							onClick={() => accept(invitation.id, invitation.organizationId)}
						>
							<Check />
							Accept
						</Button>
					</li>
				))}
				{others.map((org) => (
					<li
						key={org.id}
						className="flex items-center justify-between gap-4 px-3.5 py-2.5"
					>
						<span className="text-sm font-medium text-foreground">
							{org.name}
						</span>
						<Button
							size="sm"
							variant="outline"
							isLoading={pending === org.id}
							disabled={pending !== null}
							onClick={() => {
								setPending(org.id);
								switchTo(org.id);
							}}
						>
							<ArrowRightLeft />
							Switch
						</Button>
					</li>
				))}
			</ul>
		</div>
	);
};
