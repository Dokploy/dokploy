"use client";

import { Link } from "@tanstack/react-router";
import { KeyRound, Loader2, Lock, Mail } from "lucide-react";
import { EmptyState } from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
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
	const actions = (
		<>
			<Button asChild size="sm">
				<Link to="/settings/$section" params={{ section: "license" }}>
					<KeyRound />
					{ctaLabel}
				</Link>
			</Button>
			<Button asChild variant="ghost" size="sm">
				<a href="https://dokploy.com/contact" target="_blank" rel="noreferrer">
					<Mail />
					Contact us ↗
				</a>
			</Button>
		</>
	);

	if (!compact) {
		return (
			<StackedCard title="Enterprise" className="p-0">
				<EmptyState
					icon={Lock}
					title={title}
					description={description}
					action={actions}
				/>
			</StackedCard>
		);
	}

	return (
		<div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-center">
			<div className="flex size-9 items-center justify-center rounded-lg border bg-card shadow-xs">
				<Lock className="size-4 text-muted-foreground" />
			</div>
			<div className="flex max-w-md flex-col items-center gap-1.5">
				<span className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
					Enterprise
				</span>
				<span className="text-sm font-medium text-foreground">{title}</span>
				<span className="text-[13px] leading-relaxed text-muted-foreground">
					{description}
				</span>
			</div>
			<div className="flex items-center gap-2 pt-1">{actions}</div>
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
