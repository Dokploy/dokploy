import { useState } from "react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Label } from "~/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";

type Requirement = "none" | "two_factor" | "passkey";

const DESCRIPTIONS: Record<Requirement, string> = {
	none: "Members can sign in with any method enabled on this server.",
	two_factor:
		"Members who have a password must set up two-factor authentication before they can use this organization. Members without a password (SSO or social sign-in only) are not affected. Existing API keys keep working.",
	passkey:
		"Members must sign in with a passkey or with this organization's SSO to use this organization. Password and social sign-ins are blocked until they sign in again with a passkey. Existing API keys keep working.",
};

const SUMMARIES: Record<Requirement, string> = {
	none: "Any sign-in method enabled on this server.",
	two_factor:
		"Password users must set up 2FA. SSO-only users and API keys are not affected.",
	passkey:
		"Members must sign in with a passkey or this organization's SSO. API keys keep working.",
};

export const SignInRequirementSettings = () => {
	const utils = api.useUtils();
	const { data: organization } = api.organization.active.useQuery();
	const { data: compliance } = api.organization.signInCompliance.useQuery();
	const { mutateAsync, isPending } =
		api.organization.updateSignInRequirement.useMutation();
	const [pending, setPending] = useState<Requirement | null>(null);

	const current = (organization?.signInRequirement ?? "none") as Requirement;

	const apply = async (requirement: Requirement) => {
		try {
			await mutateAsync({ requirement });
			await Promise.all([
				utils.organization.active.invalidate(),
				utils.organization.signInCompliance.invalidate(),
			]);
			toast.success("Sign-in requirement updated");
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Error updating the sign-in requirement",
			);
		}
	};

	const onChange = (value: string) => {
		const requirement = value as Requirement;
		if (requirement === current) return;
		if (requirement === "none") {
			void apply(requirement);
			return;
		}
		setPending(requirement);
	};

	const affected =
		pending && compliance
			? compliance.filter((m) =>
					pending === "two_factor" ? !m.meetsTwoFactor : !m.meetsPasskey,
				)
			: [];
	const notCovered =
		pending === "two_factor" && compliance
			? compliance.filter((m) => !m.hasPassword)
			: [];
	const affectedKeys = affected.reduce((sum, m) => sum + m.apiKeysCount, 0);

	return (
		<div className="flex items-center justify-between gap-x-6 gap-y-3 px-4 py-3 max-sm:flex-col max-sm:items-stretch">
			<div className="flex min-w-0 flex-col gap-0.5">
				<Label htmlFor="sign-in-requirement">Sign-in requirement</Label>
				<p className="text-xs text-muted-foreground">{SUMMARIES[current]}</p>
			</div>
			<Select
				value={current}
				onValueChange={onChange}
				disabled={isPending || !organization}
			>
				<SelectTrigger
					id="sign-in-requirement"
					size="sm"
					className="w-full shrink-0 sm:w-52"
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="none">None</SelectItem>
					<SelectItem value="two_factor">Two-factor authentication</SelectItem>
					<SelectItem value="passkey">Passkey</SelectItem>
				</SelectContent>
			</Select>

			<AlertDialog
				open={pending !== null}
				onOpenChange={(open) => {
					if (!open) setPending(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{pending === "passkey"
								? "Require passkey sign-in?"
								: "Require two-factor authentication?"}
						</AlertDialogTitle>
						<AlertDialogDescription asChild>
							<div className="flex flex-col gap-3 text-sm">
								<p>{pending ? DESCRIPTIONS[pending] : null}</p>
								{affected.length > 0 ? (
									<div>
										<p className="font-medium text-foreground">
											{affected.length} member
											{affected.length === 1 ? "" : "s"} will be asked to{" "}
											{pending === "passkey"
												? "register a passkey or use SSO"
												: "set up two-factor authentication"}
											:
										</p>
										<ul className="list-disc pl-5">
											{affected.map((m) => (
												<li key={m.userId}>
													{m.email}
													{m.apiKeysCount > 0
														? ` (${m.apiKeysCount} API key${m.apiKeysCount === 1 ? "" : "s"})`
														: ""}
												</li>
											))}
										</ul>
									</div>
								) : (
									<p>
										{pending === "passkey"
											? "All members have a passkey or this organization's SSO."
											: "All members already meet this requirement."}
									</p>
								)}
								{pending === "passkey" && (
									<p>
										Sessions started any other way are blocked right away,
										including current ones: members sign in again with their
										passkey or SSO.
									</p>
								)}
								{affectedKeys > 0 && (
									<p>
										API keys keep working. Revoke them if those members should
										lose access until they comply.
									</p>
								)}
								{notCovered.length > 0 && (
									<p>
										{notCovered.length} member
										{notCovered.length === 1 ? "" : "s"} sign in without a
										password (SSO or social) and are not affected.
									</p>
								)}
								{pending === "passkey" && (
									<p>
										Keep two-factor authentication enabled on your own account:
										it is how you register a new passkey if you lose yours.
									</p>
								)}
							</div>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								if (pending) void apply(pending);
								setPending(null);
							}}
						>
							Confirm
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
};
