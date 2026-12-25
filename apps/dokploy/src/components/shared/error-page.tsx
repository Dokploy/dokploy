import { Link } from "@tanstack/react-router";
import { TRPCClientError } from "@trpc/client";
import { Logo } from "~/components/shared/logo";
import { Button, buttonVariants } from "~/components/ui/button";
import { useWhitelabelingPublic } from "~/utils/hooks/use-whitelabeling";

interface Props {
	statusCode?: number;
	error?: unknown;
	onRetry?: () => void;
}

export function ErrorPage({ statusCode, error, onRetry }: Props) {
	const trpcData = error instanceof TRPCClientError ? error.data : undefined;
	const message = error instanceof Error ? error.message : String(error ?? "");
	const stack = trpcData?.stack || (error instanceof Error ? error.stack : "");
	const displayStatusCode = statusCode || 500;
	const { config: whitelabeling } = useWhitelabelingPublic();
	const appName = whitelabeling?.appName || "Dokploy";
	const logoUrl = whitelabeling?.logoUrl || undefined;
	const logoLightUrl = whitelabeling?.logoLightUrl || undefined;
	const errorTitle = whitelabeling?.errorPageTitle;
	const errorDescription = whitelabeling?.errorPageDescription;

	return (
		<div className="h-screen">
			<div className="max-w-200 flex flex-col mx-auto size-full">
				<header className="mb-auto flex justify-center z-50 w-full py-4">
					<nav className="px-4 sm:px-6 lg:px-8" aria-label="Global">
						<Link to="/" className="flex flex-row items-center gap-2">
							<Logo logoUrl={logoUrl} logoLightUrl={logoLightUrl} />
							<span className="font-medium text-sm">{appName}</span>
						</Link>
					</nav>
				</header>
				<main id="content">
					<div className="text-center py-10 px-4 sm:px-6 lg:px-8">
						<h1 className="block text-7xl font-bold text-primary sm:text-9xl">
							{displayStatusCode}
						</h1>
						<p className="mt-3 text-muted-foreground">
							{errorTitle
								? errorTitle
								: statusCode === 404
									? "Sorry, we couldn't find your page."
									: "Oops, something went wrong."}
						</p>
						{errorDescription && (
							<p className="mt-2 text-muted-foreground text-sm">
								{errorDescription}
							</p>
						)}
						{message && (
							<div className="mx-auto mt-6 max-w-2xl rounded-lg border border-border bg-muted/40 p-4 text-left">
								<p className="break-words font-mono text-sm">{message}</p>
								{trpcData?.code && (
									<p className="mt-1 font-mono text-xs text-muted-foreground">
										{trpcData.code}
									</p>
								)}
								{stack && (
									<details className="mt-3">
										<summary className="cursor-pointer text-xs text-muted-foreground">
											Stack trace
										</summary>
										<pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
											{stack}
										</pre>
									</details>
								)}
							</div>
						)}
						<div className="mt-5 flex flex-col justify-center items-center gap-2 sm:flex-row sm:gap-3">
							{onRetry && (
								<Button variant="secondary" onClick={onRetry}>
									Try again
								</Button>
							)}
							<Link
								to="/projects"
								className={buttonVariants({
									variant: "secondary",
									className: "flex flex-row gap-2",
								})}
							>
								<svg
									className="shrink-0 size-4"
									xmlns="http://www.w3.org/2000/svg"
									width="24"
									height="24"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									strokeWidth="2"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d="m15 18-6-6 6-6" />
								</svg>
								Go to homepage
							</Link>
						</div>
					</div>
				</main>

				<footer className="mt-auto text-center py-5">
					<div className="max-w-8xl mx-auto px-4 sm:px-6 lg:px-8">
						<p className="text-sm text-gray-500">
							{whitelabeling?.footerText ? (
								whitelabeling.footerText
							) : (
								<a
									href="https://github.com/Dokploy/dokploy/issues"
									target="_blank"
									rel="noreferrer"
									className="underline hover:text-primary transition-colors"
								>
									Submit Log in issue on Github
								</a>
							)}
						</p>
					</div>
				</footer>
			</div>
		</div>
	);
}
