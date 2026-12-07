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

// The panel is keyed by service id, so each mounted DatabasePanel always calls the same useOne hook.
export const DATABASES = {
	postgres: {
		useOne: (id: string) =>
			api.postgres.one.useQuery({ postgresId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdatePostgres postgresId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralPostgres postgresId={id} />
				<ShowInternalPostgresCredentials postgresId={id} />
				<ShowExternalPostgresCredentials postgresId={id} />
			</>
		),
	},
	mysql: {
		useOne: (id: string) =>
			api.mysql.one.useQuery({ mysqlId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMysql mysqlId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralMysql mysqlId={id} />
				<ShowInternalMysqlCredentials mysqlId={id} />
				<ShowExternalMysqlCredentials mysqlId={id} />
			</>
		),
	},
	mariadb: {
		useOne: (id: string) =>
			api.mariadb.one.useQuery({ mariadbId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMariadb mariadbId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralMariadb mariadbId={id} />
				<ShowInternalMariadbCredentials mariadbId={id} />
				<ShowExternalMariadbCredentials mariadbId={id} />
			</>
		),
	},
	mongo: {
		useOne: (id: string) =>
			api.mongo.one.useQuery({ mongoId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMongo mongoId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralMongo mongoId={id} />
				<ShowInternalMongoCredentials mongoId={id} />
				<ShowExternalMongoCredentials mongoId={id} />
			</>
		),
	},
	redis: {
		useOne: (id: string) =>
			api.redis.one.useQuery({ redisId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateRedis redisId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralRedis redisId={id} />
				<ShowInternalRedisCredentials redisId={id} />
				<ShowExternalRedisCredentials redisId={id} />
			</>
		),
	},
	libsql: {
		useOne: (id: string) =>
			api.libsql.one.useQuery({ libsqlId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateLibsql libsqlId={id} />,
		General: ({ id }: { id: string }) => (
			<>
				<ShowGeneralLibsql libsqlId={id} />
				<ShowInternalLibsqlCredentials libsqlId={id} />
				<ShowExternalLibsqlCredentials libsqlId={id} />
			</>
		),
	},
};
