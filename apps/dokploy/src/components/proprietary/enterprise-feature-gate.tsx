"use client";

import { Link } from "@tanstack/react-router";
import { KeyRound, Loader2, Lock, Mail } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface EnterpriseFeatureLockedProps {
	title?: string;
	description?: string;
	ctaLabel?: string;
	compact?: boolean;
}

export function EnterpriseFeatureLocked({
	title = "Enterprise feature",
	description = "This feature is part of Dokploy Enterprise. Add a valid license to use it.",
	ctaLabel = "Add license",
	compact = false,
}: EnterpriseFeatureLockedProps) {
	return (
		<div
			className={cn(
				"flex flex-col items-center rounded-xl border border-dashed text-center",
				compact ? "gap-3 px-4 py-6" : "gap-4 px-6 py-12",
			)}
		>
			<div
				className={cn(
					"flex items-center justify-center rounded-lg border bg-card shadow-xs",
					compact ? "size-9" : "size-11",
				)}
			>
				<Lock
					className={cn(
						"text-muted-foreground",
						compact ? "size-4" : "size-[18px]",
					)}
				/>
			</div>
			<div className="flex max-w-md flex-col items-center gap-1.5">
				<span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
					Enterprise
				</span>
				<span
					className={cn(
						"font-medium text-foreground",
						compact ? "text-sm" : "text-base",
					)}
				>
					{title}
				</span>
				<span className="text-[13px] leading-relaxed text-muted-foreground">
					{description}
				</span>
			</div>
			<div className="flex items-center gap-2 pt-1">
				<Button asChild size="sm">
					<Link to="/settings/$section" params={{ section: "license" }}>
						<KeyRound />
						{ctaLabel}
					</Link>
				</Button>
				<Button asChild variant="ghost" size="sm">
					<a
						href="https://dokploy.com/contact"
						target="_blank"
						rel="noreferrer"
					>
						<Mail />
						Contact us ↗
					</a>
				</Button>
			</div>
		</div>
	);
}

interface EnterpriseFeatureGateProps {
	children: React.ReactNode;
	/** Props for the locked state when license is invalid */
	lockedProps?: Omit<EnterpriseFeatureLockedProps, "compact">;
	/** Show loading spinner while checking license */
	fallback?: React.ReactNode;
}

/**
 * Renders children only when the instance has a valid enterprise license.
 * Otherwise shows EnterpriseFeatureLocked.
 */
export function EnterpriseFeatureGate({
	children,
	lockedProps,
	fallback,
}: EnterpriseFeatureGateProps) {
	const { data: haveValidLicense, isPending } =
		api.licenseKey.haveValidLicenseKey.useQuery();

	if (isPending) {
		if (fallback) return <>{fallback}</>;
		return (
			<div className="flex items-center gap-2 justify-center min-h-[25vh]">
				<Loader2 className="size-6 text-muted-foreground animate-spin" />
				<span className="text-sm text-muted-foreground">
					Checking license...
				</span>
			</div>
		);
	}

	if (!haveValidLicense) {
		return <EnterpriseFeatureLocked {...lockedProps} />;
	}

	return <>{children}</>;
}
