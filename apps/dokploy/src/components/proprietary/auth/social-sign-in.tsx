import { SignInWithGithub } from "./sign-in-with-github";
import { SignInWithGoogle } from "./sign-in-with-google";

/** GitHub and Google side by side, then a divider before the email form. */
export function SocialSignIn({ dividerLabel }: { dividerLabel: string }) {
	return (
		<div className="mb-4 space-y-4">
			<div className="grid grid-cols-2 gap-2">
				<SignInWithGithub />
				<SignInWithGoogle />
			</div>
			<div className="flex items-center gap-3 text-xs text-muted-foreground">
				<span className="h-px flex-1 bg-border" />
				{dividerLabel}
				<span className="h-px flex-1 bg-border" />
			</div>
		</div>
	);
}
