export const parspackRecordTypes = [
	"A",
	"CNAME",
	"MX",
	"TXT",
	"NS",
	"SRV",
	"CAA",
] as const;

export const parspackTtls = [
	1, 2, 5, 10, 30, 60, 120, 180, 300, 600, 900, 1800, 2700, 3600, 7200, 10800,
	18000, 36000, 43200, 86400, 259200, 604800, 864000, 1296000, 2592000,
];
