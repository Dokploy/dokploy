import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import { toast } from "sonner";
import {
	OnboardingHeader,
	OnboardingLayout,
} from "~/components/layouts/onboarding-layout";
import { AlertBlock } from "~/components/shared/alert-block";
import { DialogAction } from "~/components/shared/dialog-action";
import { ViewAllDialog } from "~/components/shared/view-all-dialog";
import { Button } from "~/components/ui/button";
import { CardDescription } from "~/components/ui/card";
import { api } from "~/utils/api";

export const Route = createFileRoute("/ownership-transfer")({
	beforeLoad: async ({ context }) => {
		const isCloud = await context.trpc.settings.isCloud.fetch();
		const session = isCloud
			? null
			: await context.trpc.user.session.fetch().catch(() => null);
		if (isCloud || !session) {
			throw redirect({ to: "/" });
		}
	},
	loader: async ({ context }) => {
		await context.trpc.whitelabeling.getPublic.prefetch();
	},
	component: OwnershipTransferPage,
});

function OwnershipTransferPage() {
	return (
		<OnboardingLayout>
			<OwnershipTransfer />
		</OnboardingLayout>
	);
}

function OwnershipTransfer() {
	const navigate = useNavigate();
	const utils = api.useUtils();
	const { data: transfer, isLoading } =
		api.ownershipTransfer.incoming.useQuery();
	const { mutateAsync: acceptTransfer, isPending: isAccepting } =
		api.ownershipTransfer.accept.useMutation();
	const { mutateAsync: declineTransfer, isPending: isDeclining } =
		api.ownershipTransfer.decline.useMutation();

	return (
		<>
			<OnboardingHeader title="Ownership Transfer" />

			{isLoading ? (
				<CardDescription className="text-center">
					Loading ownership transfer...
				</CardDescription>
			) : !transfer ? (
				<div className="flex flex-col gap-4 w-full">
					<AlertBlock type="info">
						You don't have a pending ownership transfer.
					</AlertBlock>
					<Button asChild className="w-full">
						<Link to="/dashboard/home">Go to Dashboard</Link>
					</Button>
				</div>
			) : (
				<div className="flex flex-col gap-4 w-full">
					<CardDescription>
						<strong className="break-words">{transfer.fromUser.email}</strong>{" "}
						wants to make you the owner of this Dokploy instance
						{transfer.organizations.length === 0
							? "."
							: transfer.organizations.length === 1
								? " and its organization. They will stay in it as a member."
								: ` and all ${transfer.organizations.length} of its organizations. They will stay in them as a member.`}{" "}
						<ViewAllDialog
							items={transfer.organizations.map((org) => ({
								id: org.id,
								label: org.name,
							}))}
							title="Organizations to transfer"
							noun={{ one: "organization", other: "organizations" }}
						/>
					</CardDescription>
					<CardDescription>
						Expires on {new Date(transfer.expiresAt).toLocaleString()}.
					</CardDescription>

					<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<DialogAction
							title="Decline Ownership Transfer"
							description="The current owner will keep ownership of the instance."
							type="destructive"
							onClick={async () => {
								await declineTransfer()
									.then(async () => {
										toast.success("Ownership transfer declined");
										await utils.ownershipTransfer.invalidate();
										navigate({ to: "/dashboard/home" });
									})
									.catch((err) => {
										toast.error(
											err?.message || "Error declining ownership transfer",
										);
									});
							}}
						>
							<Button
								className="w-full sm:w-auto"
								variant="secondary"
								isLoading={isDeclining}
							>
								Decline
							</Button>
						</DialogAction>
						<DialogAction
							title="Accept Ownership Transfer"
							description="You will become the owner of this instance and of every organization listed."
							type="default"
							onClick={async () => {
								await acceptTransfer()
									.then(async () => {
										toast.success("You are now the owner of this instance");
										await utils.invalidate();
										navigate({ to: "/dashboard/home" });
									})
									.catch((err) => {
										toast.error(
											err?.message || "Error accepting ownership transfer",
										);
									});
							}}
						>
							<Button className="w-full sm:w-auto" isLoading={isAccepting}>
								Accept Ownership
							</Button>
						</DialogAction>
					</div>
				</div>
			)}
		</>
	);
}
