import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { authClient } from "~/lib/auth-client";
import { api } from "~/utils/api";

export const InvitationsBell = () => {
	const utils = api.useUtils();
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: invitations } = api.user.getInvitations.useQuery();
	const { data: ownershipTransfer } = api.ownershipTransfer.incoming.useQuery(
		undefined,
		{ enabled: isCloud === false },
	);
	const pendingCount = (invitations?.length ?? 0) + (ownershipTransfer ? 1 : 0);

	const accept = async (invitationId: string) => {
		const { error } = await authClient.organization.acceptInvitation({
			invitationId,
		});
		if (error) {
			toast.error(error.message || "Error accepting invitation");
			return;
		}
		toast.success("Invitation accepted");
		await Promise.all([
			utils.user.getInvitations.invalidate(),
			utils.organization.all.invalidate(),
		]);
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					className="relative flex-none text-muted-foreground"
					aria-label={
						pendingCount > 0
							? `Invitations (${pendingCount} pending)`
							: "Invitations"
					}
				>
					<Bell className="size-4" />
					{pendingCount > 0 && (
						<span className="absolute top-0 right-0 flex size-4 items-center justify-center rounded-full bg-blue-500 text-[10px] text-white">
							{pendingCount}
						</span>
					)}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-80">
				<DropdownMenuLabel>Pending invitations</DropdownMenuLabel>
				{ownershipTransfer && (
					<DropdownMenuItem
						asChild
						className="flex-col items-start gap-1 px-2 py-2.5"
					>
						<Link to="/ownership-transfer">
							<span className="font-medium">Instance ownership transfer</span>
							<span className="break-words text-xs text-muted-foreground">
								From {ownershipTransfer.fromUser.email} · expires{" "}
								{new Date(ownershipTransfer.expiresAt).toLocaleDateString()}
							</span>
						</Link>
					</DropdownMenuItem>
				)}
				{invitations?.map((invitation) => (
					<div
						key={invitation.id}
						className="flex items-center gap-3 px-2 py-2.5 text-sm"
					>
						<div className="flex min-w-0 flex-1 flex-col gap-1">
							<span className="truncate font-medium">
								{invitation.organization?.name}
							</span>
							<span className="text-xs text-muted-foreground">
								<span className="capitalize">{invitation.role}</span> · expires{" "}
								{new Date(invitation.expiresAt).toLocaleDateString()}
							</span>
						</div>
						<DialogAction
							title="Accept invitation?"
							description={`You will join ${invitation.organization?.name}.`}
							type="default"
							onClick={() => accept(invitation.id)}
						>
							<Button size="sm" variant="secondary">
								Accept
							</Button>
						</DialogAction>
					</div>
				))}
				{pendingCount === 0 && (
					<DropdownMenuItem disabled>No pending invitations</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
