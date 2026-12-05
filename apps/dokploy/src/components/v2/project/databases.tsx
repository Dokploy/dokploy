import type { ReactNode } from "react";
import { ShowExternalLibsqlCredentials } from "~/components/dashboard/libsql/general/show-external-libsql-credentials";
import { ShowGeneralLibsql } from "~/components/dashboard/libsql/general/show-general-libsql";
import { ShowInternalLibsqlCredentials } from "~/components/dashboard/libsql/general/show-internal-libsql-credentials";
import { UpdateLibsql } from "~/components/dashboard/libsql/update-libsql";
import { ShowExternalMariadbCredentials } from "~/components/dashboard/mariadb/general/show-external-mariadb-credentials";
import { ShowGeneralMariadb } from "~/components/dashboard/mariadb/general/show-general-mariadb";
import { ShowInternalMariadbCredentials } from "~/components/dashboard/mariadb/general/show-internal-mariadb-credentials";
import { UpdateMariadb } from "~/components/dashboard/mariadb/update-mariadb";
import { ShowExternalMongoCredentials } from "~/components/dashboard/mongo/general/show-external-mongo-credentials";
import { ShowGeneralMongo } from "~/components/dashboard/mongo/general/show-general-mongo";
import { ShowInternalMongoCredentials } from "~/components/dashboard/mongo/general/show-internal-mongo-credentials";
import { UpdateMongo } from "~/components/dashboard/mongo/update-mongo";
import { ShowExternalMysqlCredentials } from "~/components/dashboard/mysql/general/show-external-mysql-credentials";
import { ShowGeneralMysql } from "~/components/dashboard/mysql/general/show-general-mysql";
import { ShowInternalMysqlCredentials } from "~/components/dashboard/mysql/general/show-internal-mysql-credentials";
import { UpdateMysql } from "~/components/dashboard/mysql/update-mysql";
import { ShowExternalPostgresCredentials } from "~/components/dashboard/postgres/general/show-external-postgres-credentials";
import { ShowGeneralPostgres } from "~/components/dashboard/postgres/general/show-general-postgres";
import { ShowInternalPostgresCredentials } from "~/components/dashboard/postgres/general/show-internal-postgres-credentials";
import { UpdatePostgres } from "~/components/dashboard/postgres/update-postgres";
import { ShowExternalRedisCredentials } from "~/components/dashboard/redis/general/show-external-redis-credentials";
import { ShowGeneralRedis } from "~/components/dashboard/redis/general/show-general-redis";
import { ShowInternalRedisCredentials } from "~/components/dashboard/redis/general/show-internal-redis-credentials";
import { UpdateRedis } from "~/components/dashboard/redis/update-redis";
import { api } from "~/utils/api";
import type { DatabaseType } from "./services";

export const DATABASES: Record<
	DatabaseType,
	{ general: (id: string) => ReactNode; update: (id: string) => ReactNode }
> = {
	postgres: {
		general: (id) => (
			<>
				<ShowGeneralPostgres postgresId={id} />
				<ShowInternalPostgresCredentials postgresId={id} />
				<ShowExternalPostgresCredentials postgresId={id} />
			</>
		),
		update: (id) => <UpdatePostgres postgresId={id} />,
	},
	mysql: {
		general: (id) => (
			<>
				<ShowGeneralMysql mysqlId={id} />
				<ShowInternalMysqlCredentials mysqlId={id} />
				<ShowExternalMysqlCredentials mysqlId={id} />
			</>
		),
		update: (id) => <UpdateMysql mysqlId={id} />,
	},
	mariadb: {
		general: (id) => (
			<>
				<ShowGeneralMariadb mariadbId={id} />
				<ShowInternalMariadbCredentials mariadbId={id} />
				<ShowExternalMariadbCredentials mariadbId={id} />
			</>
		),
		update: (id) => <UpdateMariadb mariadbId={id} />,
	},
	mongo: {
		general: (id) => (
			<>
				<ShowGeneralMongo mongoId={id} />
				<ShowInternalMongoCredentials mongoId={id} />
				<ShowExternalMongoCredentials mongoId={id} />
			</>
		),
		update: (id) => <UpdateMongo mongoId={id} />,
	},
	redis: {
		general: (id) => (
			<>
				<ShowGeneralRedis redisId={id} />
				<ShowInternalRedisCredentials redisId={id} />
				<ShowExternalRedisCredentials redisId={id} />
			</>
		),
		update: (id) => <UpdateRedis redisId={id} />,
	},
	libsql: {
		general: (id) => (
			<>
				<ShowGeneralLibsql libsqlId={id} />
				<ShowInternalLibsqlCredentials libsqlId={id} />
				<ShowExternalLibsqlCredentials libsqlId={id} />
			</>
		),
		update: (id) => <UpdateLibsql libsqlId={id} />,
	},
};

export const useDatabase = (type: DatabaseType, id: string) => {
	const options = (target: DatabaseType) => ({
		enabled: type === target,
		refetchInterval: 5000,
	});
	const queries = {
		postgres: api.postgres.one.useQuery(
			{ postgresId: id },
			options("postgres"),
		),
		mysql: api.mysql.one.useQuery({ mysqlId: id }, options("mysql")),
		mariadb: api.mariadb.one.useQuery({ mariadbId: id }, options("mariadb")),
		mongo: api.mongo.one.useQuery({ mongoId: id }, options("mongo")),
		redis: api.redis.one.useQuery({ redisId: id }, options("redis")),
		libsql: api.libsql.one.useQuery({ libsqlId: id }, options("libsql")),
	};
	return queries[type].data;
};
