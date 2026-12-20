import React from "react";
import { EnterpriseFeatureGate } from "~/components/proprietary/enterprise-feature-gate";
import { api } from "~/utils/api";
import { columns } from "./columns";
import { type AuditLogFilters, DataTable } from "./data-table";
import type { AuditLogQueryFilters } from "./export-audit-logs";

function AuditLogsContent() {
	const [pageIndex, setPageIndex] = React.useState(0);
	const [pageSize, setPageSize] = React.useState(50);
	const [filters, setFilters] = React.useState<AuditLogFilters>({
		userEmail: "",
		resourceName: "",
		action: "",
		resourceType: "",
		dateRange: undefined,
	});

	const [debouncedText, setDebouncedText] = React.useState({
		userEmail: "",
		resourceName: "",
	});

	React.useEffect(() => {
		const t = setTimeout(() => {
			setDebouncedText({
				userEmail: filters.userEmail,
				resourceName: filters.resourceName,
			});
			setPageIndex(0);
		}, 400);
		return () => clearTimeout(t);
	}, [filters.userEmail, filters.resourceName]);

	const handleFilterChange = <K extends keyof AuditLogFilters>(
		key: K,
		value: AuditLogFilters[K],
	) => {
		setFilters((prev) => ({ ...prev, [key]: value }));
		if (key !== "userEmail" && key !== "resourceName") {
			setPageIndex(0);
		}
	};

	const handlePageSizeChange = (size: number) => {
		setPageSize(size);
		setPageIndex(0);
	};

	const appliedFilters: AuditLogQueryFilters = {
		userEmail: debouncedText.userEmail || undefined,
		resourceName: debouncedText.resourceName || undefined,
		action: filters.action || undefined,
		resourceType: filters.resourceType || undefined,
		from: filters.dateRange?.from,
		to: filters.dateRange?.to,
	};

	const { data, isLoading } = api.auditLog.all.useQuery({
		...appliedFilters,
		limit: pageSize,
		offset: pageIndex * pageSize,
	});

	return (
		<DataTable
			columns={columns}
			data={data?.logs ?? []}
			total={data?.total ?? 0}
			exportLimit={data?.exportLimit}
			pageIndex={pageIndex}
			pageSize={pageSize}
			filters={filters}
			appliedFilters={appliedFilters}
			onPageChange={setPageIndex}
			onPageSizeChange={handlePageSizeChange}
			onFilterChange={handleFilterChange}
			isLoading={isLoading}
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
