import React from "react";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { api } from "~/utils/api";
import { type AuditLogFilters, AuditLogList } from "./audit-log-list";
import type { AuditLogQueryFilters } from "./export-audit-logs";

function AuditLogsContent() {
	const [pageIndex, setPageIndex] = React.useState(0);
	const [pageSize, setPageSize] = React.useState(50);
	const [filters, setFilters] = React.useState<AuditLogFilters>({
		search: "",
		action: "",
		resourceType: "",
		status: "",
		dateRange: undefined,
	});

	const [search, setSearch] = React.useState("");

	React.useEffect(() => {
		const t = setTimeout(() => {
			setSearch(filters.search.trim());
			setPageIndex(0);
		}, 400);
		return () => clearTimeout(t);
	}, [filters.search]);

	const handleFilterChange = (next: Partial<AuditLogFilters>) => {
		setFilters((prev) => ({ ...prev, ...next }));
		if (!("search" in next)) setPageIndex(0);
	};

	const handlePageSizeChange = (size: number) => {
		setPageSize(size);
		setPageIndex(0);
	};

	const appliedFilters: AuditLogQueryFilters = {
		search: search || undefined,
		action: filters.action || undefined,
		resourceType: filters.resourceType || undefined,
		status: filters.status || undefined,
		from: filters.dateRange?.from,
		to: filters.dateRange?.to,
	};

	const { data, isLoading, isError } = api.auditLog.all.useQuery({
		...appliedFilters,
		limit: pageSize,
		offset: pageIndex * pageSize,
	});

	return (
		<AuditLogList
			logs={data?.logs ?? []}
			total={data?.total ?? 0}
			pageIndex={pageIndex}
			pageSize={pageSize}
			filters={filters}
			appliedFilters={appliedFilters}
			onPageChange={setPageIndex}
			onPageSizeChange={handlePageSizeChange}
			onFilterChange={handleFilterChange}
			isLoading={isLoading}
			isError={isError}
		/>
	);
}

export function ShowAuditLogs() {
	return (
		<EnterpriseFeatureGate
			lockedProps={{
				title: "Audit Logs",
				description:
					"Full visibility into every action across your organization. Add a valid license to use it.",
				ctaLabel: "Manage license",
			}}
		>
			<AuditLogsContent />
		</EnterpriseFeatureGate>
	);
}
