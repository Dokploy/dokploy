/**
 * Where a Postgres container keeps its data directory.
 *
 * The official image uses /var/lib/postgresql/data up to Postgres 17. Postgres
 * 18 moved PGDATA to /var/lib/postgresql/<major>/docker and moved the declared
 * volume to /var/lib/postgresql, so a volume mounted at the old path leaves the
 * cluster outside the volume: the container comes back on an empty database
 * every time it is recreated.
 *
 * Dokploy derives the volume mount path from the image once, at creation, and
 * warns about a mismatch in the database Advanced settings, so both places read
 * the path from here.
 */
export const POSTGRES_LEGACY_DATA_PATH = "/var/lib/postgresql/data";

/**
 * Images built `FROM postgres:<major>` that do not override PGDATA, so they
 * follow the data directory of their base image. Their tag carries the
 * Postgres major, for example postgis/postgis:18-3.7,
 * pgvector/pgvector:pg18 and timescale/timescaledb:latest-pg18.
 *
 * Images that keep their own layout are deliberately absent: for example
 * ghcr.io/railwayapp-templates/postgres-ssl enforces the pre-18 path on
 * purpose, and timescale/timescaledb-ha uses /home/postgres/pgdata.
 */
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
		/^pg(\d+)(?:$|[-.])/i, // pgvector: pg18, pg18-trixie
		/-pg(\d+)(?:$|[-.])/i, // timescaledb: latest-pg18, 2.20.0-pg18
		/^(\d+)(?:$|[-.])/, // postgis: 18-3.7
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
	const officialMajor = dockerImage.match(/(?:^|\/)postgres:(\d+)/)?.[1];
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
