import { UpdateLibsql } from "~/components/dashboard/libsql/update-libsql";
import { UpdateMariadb } from "~/components/dashboard/mariadb/update-mariadb";
import { UpdateMongo } from "~/components/dashboard/mongo/update-mongo";
import { UpdateMysql } from "~/components/dashboard/mysql/update-mysql";
import { UpdatePostgres } from "~/components/dashboard/postgres/update-postgres";
import { UpdateRedis } from "~/components/dashboard/redis/update-redis";
import { api } from "~/utils/api";
import {
	LibsqlConnection,
	MariadbConnection,
	MongoConnection,
	MysqlConnection,
	PostgresConnection,
	RedisConnection,
} from "./database-connection";

// The panel is keyed by service id, so each mounted DatabasePanel always calls the same useOne hook.
export const DATABASES = {
	postgres: {
		useOne: (id: string) =>
			api.postgres.one.useQuery({ postgresId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdatePostgres postgresId={id} />,
		General: PostgresConnection,
	},
	mysql: {
		useOne: (id: string) =>
			api.mysql.one.useQuery({ mysqlId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMysql mysqlId={id} />,
		General: MysqlConnection,
	},
	mariadb: {
		useOne: (id: string) =>
			api.mariadb.one.useQuery({ mariadbId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMariadb mariadbId={id} />,
		General: MariadbConnection,
	},
	mongo: {
		useOne: (id: string) =>
			api.mongo.one.useQuery({ mongoId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateMongo mongoId={id} />,
		General: MongoConnection,
	},
	redis: {
		useOne: (id: string) =>
			api.redis.one.useQuery({ redisId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateRedis redisId={id} />,
		General: RedisConnection,
	},
	libsql: {
		useOne: (id: string) =>
			api.libsql.one.useQuery({ libsqlId: id }, { refetchInterval: 5000 }),
		Update: ({ id }: { id: string }) => <UpdateLibsql libsqlId={id} />,
		General: LibsqlConnection,
	},
};
