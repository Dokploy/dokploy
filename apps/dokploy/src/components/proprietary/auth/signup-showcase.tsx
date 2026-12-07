"use client";

import {
	Activity,
	Bot,
	Boxes,
	ChevronLeft,
	ChevronRight,
	Cloud,
	Database,
	Layers,
	LayoutTemplate,
	type LucideIcon,
	Rocket,
	Shield,
	Terminal,
	Unlock,
	Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "~/lib/utils";

interface ShowcaseItem {
	icon: LucideIcon;
	title: string;
	description: string;
}

const SLIDES: ShowcaseItem[][] = [
	[
		{
			icon: Users,
			title: "Team access",
			description:
				"Anyone in your team can deploy simply and securely in a safe, governed environment.",
		},
		{
			icon: Layers,
			title: "Open source",
			description:
				"Deploy for free with the open-source alternative to Netlify, Vercel, and Heroku.",
		},
		{
			icon: Bot,
			title: "AI sandbox",
			description:
				"Unleash the power of AI and test AI-generated code in a sandbox before deploying to a live URL.",
		},
		{
			icon: Shield,
			title: "Enterprise ready",
			description:
				"Scale when you're ready with granular RBAC, SSO, audit logs, rollback and multi-tenancy.",
		},
	],
	[
		{
			icon: Rocket,
			title: "Any stack",
			description:
				"Deploy any application using Nixpacks, Heroku Buildpacks, or your own Dockerfile.",
		},
		{
			icon: Boxes,
			title: "Docker Compose",
			description:
				"Deploy complex applications natively with full Docker Compose integration.",
		},
		{
			icon: Cloud,
			title: "Multi-server",
			description:
				"Effortlessly deploy your applications on remote servers, with zero configuration hassle.",
		},
		{
			icon: LayoutTemplate,
			title: "Ready templates",
			description:
				"Get started quickly with pre-configured templates for Supabase, Cal.com, PocketBase, and more.",
		},
	],
	[
		{
			icon: Database,
			title: "Managed databases",
			description:
				"Manage and back up MySQL, PostgreSQL, MongoDB, MariaDB, and Redis directly from Dokploy.",
		},
		{
			icon: Terminal,
			title: "API & CLI",
			description: "Full API and CLI access to fit any custom workflow.",
		},
		{
			icon: Activity,
			title: "Live monitoring",
			description:
				"Monitor CPU, memory, and network usage in real time across every deployment.",
		},
		{
			icon: Unlock,
			title: "No lock-in",
			description:
				"Modify, scale, and customize Dokploy however your project needs.",
		},
	],
];

const AUTO_ADVANCE_MS = 6000;
/** Delay between one card and the next when a slide changes. */
const STAGGER_MS = 60;
/** The new text waits for the old one to fade out first. */
const FADE_IN_DELAY_MS = 160;

const CARD_POSITIONS = Array.from(
	{ length: Math.max(...SLIDES.map((slide) => slide.length)) },
	(_, position) => position,
);

const slideKey = (slide: ShowcaseItem[]) =>
	slide.map((item) => item.title).join("-");

const ShowcaseCardContent = ({
	item,
	isActive,
	position,
}: {
	item: ShowcaseItem;
	isActive: boolean;
	position: number;
}) => (
	<div
		aria-hidden={!isActive || undefined}
		style={{
			transitionDelay: `${(isActive ? FADE_IN_DELAY_MS : 0) + position * STAGGER_MS}ms`,
		}}
		className={cn(
			"col-start-1 row-start-1 flex flex-col gap-2.5 transition-[opacity,filter] ease-out motion-reduce:transition-none",
			isActive
				? "opacity-100 duration-500"
				: "opacity-0 blur-[3px] duration-200",
		)}
	>
		<div className="flex items-center gap-3">
			<div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
				<item.icon className="size-4" strokeWidth={1.75} />
			</div>
			<p className="text-sm font-medium text-primary">{item.title}</p>
		</div>
		<p className="text-sm text-muted-foreground leading-snug">
			{item.description}
		</p>
	</div>
);

const NavButton = ({
	label,
	onClick,
	children,
}: {
	label: string;
	onClick: () => void;
	children: ReactNode;
}) => (
	<button
		type="button"
		aria-label={label}
		onClick={onClick}
		className="flex size-8 items-center justify-center rounded-full bg-card text-muted-foreground transition-colors duration-300 hover:text-primary"
	>
		{children}
	</button>
);

export const SignupShowcase = () => {
	const [active, setActive] = useState(0);
	const [paused, setPaused] = useState(false);
	const [reduceMotion, setReduceMotion] = useState(false);

	useEffect(() => {
		const query = window.matchMedia("(prefers-reduced-motion: reduce)");
		setReduceMotion(query.matches);
		const listener = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
		query.addEventListener("change", listener);
		return () => query.removeEventListener("change", listener);
	}, []);

	useEffect(() => {
		if (paused || reduceMotion) {
			return;
		}
		const timer = setInterval(() => {
			setActive((prev) => (prev + 1) % SLIDES.length);
		}, AUTO_ADVANCE_MS);
		return () => clearInterval(timer);
	}, [paused, reduceMotion]);

	const goTo = (index: number) => {
		setActive(((index % SLIDES.length) + SLIDES.length) % SLIDES.length);
	};

	return (
		<div
			onMouseEnter={() => setPaused(true)}
			onMouseLeave={() => setPaused(false)}
			onFocus={() => setPaused(true)}
			onBlur={() => setPaused(false)}
		>
			{/* The card boxes stay put and only their text fades. Each box stacks
			    the text of every slide in one cell, so it is as tall as its longest
			    text and nothing jumps when the slide changes. */}
			<div className="grid auto-rows-fr grid-cols-2 gap-4">
				{CARD_POSITIONS.map((position) => (
					<div key={position} className="grid rounded-lg bg-card p-4">
						{SLIDES.map((slide, slideIndex) => {
							const item = slide[position];
							return item ? (
								<ShowcaseCardContent
									key={item.title}
									item={item}
									isActive={slideIndex === active}
									position={position}
								/>
							) : null;
						})}
					</div>
				))}
			</div>

			<div className="mt-6 flex items-center justify-between gap-4">
				<div className="flex items-center gap-2">
					{SLIDES.map((slide, index) => (
						<button
							key={slideKey(slide)}
							type="button"
							aria-label={`Show showcase slide ${index + 1}`}
							aria-current={index === active}
							onClick={() => goTo(index)}
							className={cn(
								"h-1.5 rounded-full transition-all duration-300",
								index === active
									? "w-6 bg-primary"
									: "w-1.5 bg-primary/20 hover:bg-primary/40",
							)}
						/>
					))}
				</div>
				<div className="flex items-center gap-2">
					<NavButton
						label="Previous showcase slide"
						onClick={() => goTo(active - 1)}
					>
						<ChevronLeft className="size-4" strokeWidth={1.75} />
					</NavButton>
					<NavButton
						label="Next showcase slide"
						onClick={() => goTo(active + 1)}
					>
						<ChevronRight className="size-4" strokeWidth={1.75} />
					</NavButton>
				</div>
			</div>
		</div>
	);
};
