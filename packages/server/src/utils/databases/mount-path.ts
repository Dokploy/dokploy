export const POSTGRES_LEGACY_DATA_PATH = "/var/lib/postgresql/data";

const POSTGRES_VARIANT_IMAGES = [
	"postgis/postgis",
	"pgvector/pgvector",
	"timescale/timescaledb",
];

const POSTGRES_VARIANT_IMAGE_REGEX = new RegExp(
	`(?:^|/)(?:${POSTGRES_VARIANT_IMAGES.join("|")})(?::|@|$)`,
);

const postgresDataPathForMajor = (major: number) =>
	major >= 18
		? `/var/lib/postgresql/${major}/docker`
		: POSTGRES_LEGACY_DATA_PATH;

const tagOf = (dockerImage: string): string => {
	const withoutDigest = dockerImage.split("@")[0] ?? "";
	const lastColon = withoutDigest.lastIndexOf(":");
	const lastSlash = withoutDigest.lastIndexOf("/");
	return lastColon > lastSlash ? withoutDigest.slice(lastColon + 1) : "";
};

const postgresMajorFromTag = (tag: string): number | null => {
	const patterns = [
		/^pg(\d+)(?:$|[-.])/i,
		/-pg(\d+)(?:$|[-.])/i,
		/^(\d+)(?:$|[-.])/,
	];
	for (const pattern of patterns) {
		const match = tag.match(pattern);
		if (match?.[1]) {
			return Number.parseInt(match[1], 10);
		}
	}
	return null;
};

export const getPostgresDataPath = (dockerImage: string): string => {
	const officialMajor = dockerImage.match(/postgres:(\d+)/)?.[1];
	if (officialMajor) {
		return postgresDataPathForMajor(Number.parseInt(officialMajor, 10));
	}

	if (POSTGRES_VARIANT_IMAGE_REGEX.test(dockerImage)) {
		const major = postgresMajorFromTag(tagOf(dockerImage));
		if (major !== null) {
			return postgresDataPathForMajor(major);
		}
	}

	return POSTGRES_LEGACY_DATA_PATH;
};
