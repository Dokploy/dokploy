import { MB, NANO_CPU } from "~/components/ui/unit-input";

const formatNumber = (value: number, decimals = 2): string =>
	Number.isInteger(value) ? String(value) : value.toFixed(decimals);

export const formatMemory = (bytes?: string | null) => {
	const value = Number(bytes);
	if (!bytes || !Number.isFinite(value) || value <= 0) return "";
	if (value < MB) return `${value} bytes`;
	const mb = value / MB;
	return mb >= 1024
		? `${formatNumber(mb / 1024)} GB`
		: `${formatNumber(mb)} MB`;
};

export const formatCpu = (nanoCpus?: string | null) => {
	const value = Number(nanoCpus);
	if (!nanoCpus || !Number.isFinite(value) || value <= 0) return "";
	return `${formatNumber(value / NANO_CPU)} CPU`;
};
