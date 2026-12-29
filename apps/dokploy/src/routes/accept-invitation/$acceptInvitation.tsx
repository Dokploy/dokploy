import { createFileRoute } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { OnboardingLayout } from "~/components/layouts/onboarding-layout";
import { Button } from "~/components/ui/button";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/accept-invitation/$acceptInvitation")({
	component: AcceptInvitation,
});

function AcceptInvitation() {
	const { acceptInvitation: invitationId } = Route.useParams();

	return (
		<OnboardingLayout title="Accept invitation">
			<Button
				className="w-full"
				onClick={async () => {
					await authClient.organization.acceptInvitation({
						invitationId,
					});
				}}
			>
				<Check />
				Accept invitation
			</Button>
		</OnboardingLayout>
	);
}
