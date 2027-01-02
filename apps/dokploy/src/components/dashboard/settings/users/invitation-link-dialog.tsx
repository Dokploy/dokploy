import copy from "copy-to-clipboard";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";

const getInvitationLink = (invitationId: string) =>
	`${window.location.origin}/invitation?token=${invitationId}`;

export const copyInvitationLink = (invitationId: string) => {
	copy(getInvitationLink(invitationId));
	toast.success("Invitation link copied");
};

interface Props {
	invitation: { id: string; email: string };
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export const InvitationLinkDialog = ({
	invitation,
	open,
	onOpenChange,
}: Props) => (
	<Dialog open={open} onOpenChange={onOpenChange}>
		<DialogContent
			className="sm:max-w-xl"
			// Radix would focus the input and select the whole link.
			onOpenAutoFocus={(e) => {
				e.preventDefault();
				(e.currentTarget as HTMLElement).focus();
			}}
		>
			<DialogHeader>
				<DialogTitle>Share the invitation link</DialogTitle>
				<DialogDescription>
					Send this link to {invitation.email}. It expires in 48 hours.
				</DialogDescription>
			</DialogHeader>
			<Input
				readOnly
				enableCopyButton
				aria-label="Invitation link"
				className="font-mono text-xs md:text-xs"
				value={getInvitationLink(invitation.id)}
				onDoubleClick={(e) => e.currentTarget.select()}
			/>
			<div className="flex justify-end">
				<Button size="sm" onClick={() => onOpenChange(false)}>
					<Check />
					Done
				</Button>
			</div>
		</DialogContent>
	</Dialog>
);
