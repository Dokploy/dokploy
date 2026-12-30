import { Link } from "@tanstack/react-router";
import type React from "react";
import { cn } from "~/lib/utils";
import { useWhitelabelingPublic } from "~/utils/hooks/use-whitelabeling";
import {
	GithubIcon,
	MariadbIcon,
	MongodbIcon,
	MysqlIcon,
	PostgresqlIcon,
	RedisIcon,
} from "../icons/data-tools-icons";
import { Logo } from "../shared/logo";
import { FlickeringDots } from "./flickering-dots";

interface Props {
	title: React.ReactNode;
	description?: React.ReactNode;
	footer?: React.ReactNode;
	children?: React.ReactNode;
}

const SOCIAL_LINKS = [
	{
		label: "GitHub",
		href: "https://github.com/dokploy/dokploy",
		icon: <GithubIcon className="size-4" />,
	},
	{
		label: "X",
		href: "https://x.com/getdokploy",
		icon: (
			<svg viewBox="0 0 24 24" fill="currentColor" className="size-3.5">
				<path d="M10.4883 14.651L15.25 21H22.25L14.3917 10.5223L20.9308 3H18.2808L13.1643 8.88578L8.75 3H1.75L9.26086 13.0145L2.31915 21H4.96917L10.4883 14.651ZM16.25 19L5.75 5H7.75L18.25 19H16.25Z" />
			</svg>
		),
	},
	{
		label: "Discord",
		href: "https://discord.com/invite/2tBnJ3jDJc",
		icon: (
			<svg viewBox="0 0 48 48" fill="currentColor" className="size-4">
				<path d="M39.248,10.177c-2.804-1.287-5.812-2.235-8.956-2.778c-0.057-0.01-0.114,0.016-0.144,0.068	c-0.387,0.688-0.815,1.585-1.115,2.291c-3.382-0.506-6.747-0.506-10.059,0c-0.3-0.721-0.744-1.603-1.133-2.291	c-0.03-0.051-0.087-0.077-0.144-0.068c-3.143,0.541-6.15,1.489-8.956,2.778c-0.024,0.01-0.045,0.028-0.059,0.051	c-5.704,8.522-7.267,16.835-6.5,25.044c0.003,0.04,0.026,0.079,0.057,0.103c3.763,2.764,7.409,4.442,10.987,5.554	c0.057,0.017,0.118-0.003,0.154-0.051c0.846-1.156,1.601-2.374,2.248-3.656c0.038-0.075,0.002-0.164-0.076-0.194	c-1.197-0.454-2.336-1.007-3.432-1.636c-0.087-0.051-0.094-0.175-0.014-0.234c0.231-0.173,0.461-0.353,0.682-0.534	c0.04-0.033,0.095-0.04,0.142-0.019c7.201,3.288,14.997,3.288,22.113,0c0.047-0.023,0.102-0.016,0.144,0.017	c0.22,0.182,0.451,0.363,0.683,0.536c0.08,0.059,0.075,0.183-0.012,0.234c-1.096,0.641-2.236,1.182-3.434,1.634	c-0.078,0.03-0.113,0.12-0.075,0.196c0.661,1.28,1.415,2.498,2.246,3.654c0.035,0.049,0.097,0.07,0.154,0.052	c3.595-1.112,7.241-2.79,11.004-5.554c0.033-0.024,0.054-0.061,0.057-0.101c0.917-9.491-1.537-17.735-6.505-25.044	C39.293,10.205,39.272,10.187,39.248,10.177z M16.703,30.273c-2.168,0-3.954-1.99-3.954-4.435s1.752-4.435,3.954-4.435	c2.22,0,3.989,2.008,3.954,4.435C20.658,28.282,18.906,30.273,16.703,30.273z M31.324,30.273c-2.168,0-3.954-1.99-3.954-4.435	s1.752-4.435,3.954-4.435c2.22,0,3.989,2.008,3.954,4.435C35.278,28.282,33.544,30.273,31.324,30.273z" />
			</svg>
		),
	},
];

const DATABASES = [
	{ name: "PostgreSQL", icon: PostgresqlIcon },
	{ name: "MySQL", icon: MysqlIcon },
	{ name: "MariaDB", icon: MariadbIcon },
	{ name: "MongoDB", icon: MongodbIcon },
	{ name: "Redis", icon: RedisIcon },
];

const Brand = ({
	className,
	stacked,
}: {
	className?: string;
	stacked?: boolean;
}) => {
	const { config: whitelabeling } = useWhitelabelingPublic();

	return (
		<Link
			to="/"
			className={cn(
				"flex w-max max-w-full items-center text-foreground",
				stacked ? "flex-col gap-3" : "gap-2.5",
				className,
			)}
		>
			<Logo
				className={cn("flex-none", stacked ? "size-12" : "size-8")}
				logoUrl={
					whitelabeling?.loginLogoUrl || whitelabeling?.logoUrl || undefined
				}
				logoLightUrl={
					whitelabeling?.loginLogoLightUrl ||
					whitelabeling?.logoLightUrl ||
					undefined
				}
			/>
			<span className="max-w-full truncate text-lg font-semibold tracking-[-0.02em]">
				{whitelabeling?.appName || "Dokploy"}
			</span>
		</Link>
	);
};

const BrandPanel = () => {
	const { config: whitelabeling } = useWhitelabelingPublic();

	return (
		<aside className="sticky top-0 hidden h-svh p-8 pr-0 md:block">
			<div className="app-sheet flex size-full flex-col justify-between gap-8 overflow-hidden p-8">
				<div
					aria-hidden
					className="auth-grid pointer-events-none absolute inset-0"
				/>
				<Brand className="relative" />
				<div className="relative flex flex-col gap-5">
					<p className="text-4xl leading-[1.15] font-bold tracking-[-0.02em] text-balance">
						Deploy on servers you own.
					</p>
					<p className="text-lg text-balance text-muted-foreground">
						{whitelabeling?.appDescription ||
							"Apps, databases and Docker Compose, managed from one place."}
					</p>
				</div>
				<div className="relative flex flex-col gap-4">
					<p className="text-sm text-muted-foreground">
						Databases ready to deploy
					</p>
					<ul className="flex flex-wrap items-center gap-5">
						{DATABASES.map(({ name, icon: Icon }) => (
							<li key={name} title={name}>
								<Icon
									className={cn(
										"size-6",
										name === "MySQL" && "dark:brightness-250",
									)}
								/>
								<span className="sr-only">{name}</span>
							</li>
						))}
					</ul>
				</div>
			</div>
		</aside>
	);
};

export const OnboardingLayout = ({
	title,
	description,
	footer,
	children,
}: Props) => (
	<div className="grid min-h-svh w-full grid-cols-1 bg-sidebar text-foreground md:grid-cols-2 lg:grid-cols-3">
		<BrandPanel />
		<div className="relative flex min-w-0 flex-col lg:col-span-2">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-0 hidden dark:block bg-[radial-gradient(50%_80%_at_50%_-10%,color-mix(in_srgb,var(--foreground)_8%,transparent),transparent)]"
			/>
			<FlickeringDots className="auth-dots absolute inset-0 size-full" />
			<main className="relative flex flex-1 flex-col items-center justify-center px-6 py-10">
				<div className="auth-card normal-nums flex w-full max-w-sm flex-col gap-6">
					<Brand stacked className="mx-auto mb-2 md:hidden" />
					<div className="flex flex-col gap-6 max-md:app-sheet max-md:px-5 max-md:py-6">
						<div className="flex flex-col gap-1.5 text-center">
							<h1 className="text-xl font-semibold tracking-[-0.01em]">
								{title}
							</h1>
							{description && (
								<p className="text-sm text-balance text-muted-foreground">
									{description}
								</p>
							)}
						</div>
						{children}
					</div>
					{footer && (
						<div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[13px] text-muted-foreground [&_a]:text-foreground [&_a]:hover:underline [&_button]:text-foreground [&_button]:hover:underline">
							{footer}
						</div>
					)}
				</div>
			</main>
			<footer className="relative flex items-center justify-center gap-1 pb-5 text-muted-foreground/70">
				{SOCIAL_LINKS.map((link) => (
					<a
						key={link.label}
						href={link.href}
						aria-label={link.label}
						target="_blank"
						rel="noreferrer"
						className="flex size-8 items-center justify-center rounded-md transition-colors hover:bg-foreground/[0.06] hover:text-muted-foreground"
					>
						{link.icon}
					</a>
				))}
			</footer>
		</div>
	</div>
);

export const AuthError = ({ children }: { children: React.ReactNode }) => (
	<div className="app-error">{children}</div>
);

export const AuthDivider = () => (
	<div className="flex items-center gap-3 text-xs text-muted-foreground/70">
		<div className="h-px flex-1 bg-border" />
		OR
		<div className="h-px flex-1 bg-border" />
	</div>
);
