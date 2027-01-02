/** Shared, so Home and Infrastructure reuse one answer instead of each opening an SSH connection. */
export const CONNECTION_CHECK = {
	retry: false,
	staleTime: 60_000,
	refetchOnWindowFocus: false,
} as const;
