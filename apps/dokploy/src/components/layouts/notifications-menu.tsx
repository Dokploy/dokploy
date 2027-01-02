import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, Bell } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { authClient } from "~/lib/auth-client";
import { api } from "~/utils/api";

const REFRESH_MS = 60_000;

export const NotificationsMenu = () => {
	const utils = api.useUtils();
	const [open, setOpen] = useState(false);
	const [accepting, setAccepting] = useState<string | null>(null);
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: invitations } = api.user.getInvitations.useQuery(undefined, {
		refetchInterval: REFRESH_MS,
	});
	const { data: ownershipTransfer } = api.ownershipTransfer.incoming.useQuery(
		undefined,
		{ enabled: isCloud === false, refetchInterval: REFRESH_MS },
	);
	const count = (invitations?.length ?? 0) + (ownershipTransfer ? 1 : 0);

	const switchTo = async (organizationId: string) => {
		await authClient.organization.setActive({ organizationId });
		window.location.reload();
	};

	const accept = async (
		invitation: NonNullable<typeof invitations>[number],
	) => {
		setAccepting(invitation.id);
		const { error } = await authClient.organization.acceptInvitation({
			invitationId: invitation.id,
		});
		setAccepting(null);
		if (error) {
			toast.error(error.message || "Error accepting invitation");
			return;
		}
		toast.success(`You joined ${invitation.organization?.name}`, {
			action: {
				label: "Switch to it",
				onClick: () => switchTo(invitation.organizationId),
			},
		});
		await Promise.all([
			utils.user.getInvitations.invalidate(),
			utils.organization.all.invalidate(),
		]);
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				aria-label={count ? `Notifications, ${count} pending` : "Notifications"}
				className="relative flex size-8 flex-none items-center justify-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
			>
				<Bell className="size-4" />
				{count > 0 && (
					<span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground tabular-nums">
						{count}
					</span>
				)}
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 gap-0 p-0">
				<div className="border-b border-border px-4 py-3 text-sm font-medium">
					Notifications
				</div>
				{count === 0 && (
					<p className="px-4 py-8 text-center text-sm text-muted-foreground">
						Nothing new.
					</p>
				)}
				<ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
					{ownershipTransfer && (
						<li>
							<Link
								to="/ownership-transfer"
								onClick={() => setOpen(false)}
								className="flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-accent"
							>
								<span className="flex-1">
									You've been asked to take over this Dokploy instance
								</span>
								<ArrowRight className="size-4 flex-none text-muted-foreground" />
							</Link>
						</li>
					)}
					{invitations?.map((invitation) => (
						<li
							key={invitation.id}
							className="flex items-center gap-3 px-4 py-3"
						>
							<div className="flex min-w-0 flex-1 flex-col gap-0.5">
								<span className="truncate text-sm font-medium">
									{invitation.organization?.name}
								</span>
								<span className="text-xs text-muted-foreground">
									Invited as {invitation.role} · expires{" "}
									{formatDistanceToNow(new Date(invitation.expiresAt), {
										addSuffix: true,
									})}
								</span>
							</div>
							<Button
								size="sm"
								isLoading={accepting === invitation.id}
								disabled={accepting !== null}
								onClick={() => accept(invitation)}
							>
								Accept
							</Button>
						</li>
					))}
				</ul>
			</PopoverContent>
		</Popover>
	);
};
