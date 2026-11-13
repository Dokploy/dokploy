# syntax=docker/dockerfile:1
FROM node:26.15.1-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@10.34.9

FROM base AS deps
WORKDIR /usr/src/app
RUN apt-get update && apt-get install -y python3 make g++ git pkg-config libsecret-1-dev && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY patches ./patches
COPY apps/api/package.json ./apps/api/
COPY apps/dokploy/package.json ./apps/dokploy/
COPY apps/schedules/package.json ./apps/schedules/
COPY packages/server/package.json ./packages/server/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS prod-deps
# Only the API server's externals are runtime dependencies; the UI and the SSR bundle are self-contained.
# Runs before the source is copied so that code changes don't invalidate it.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter=./apps/dokploy --prod deploy --legacy /prod/app

# Drops node-pty's Windows/macOS binaries (it is compiled for Linux above), type declarations, docs and sourcemaps.
RUN rm -rf /prod/app/node_modules/.pnpm/node-pty@*/node_modules/node-pty/prebuilds \
    && find /prod/app/node_modules/.pnpm -type f \( -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" -o -name "*.map" -o -name "*.md" \) -delete

FROM deps AS build
COPY . .

ENV NODE_ENV=production
RUN pnpm --filter=./apps/dokploy run build
RUN find apps/dokploy/dist-server -name "*.map" -delete

FROM base AS dokploy
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update && apt-get install -y tini procps curl unzip zip apache2-utils iproute2 rsync git-lfs \
	&& dpkg --compare-versions "$(dpkg-query -W -f='${Version}' apache2-utils)" ge 2.4.71-1~deb12u1 \
	&& git lfs install && rm -rf /var/lib/apt/lists/*

# Dokploy drives the host's Docker through the mounted socket: the CLI and its plugins are enough, no engine.
RUN install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y docker-ce-cli=5:28.5.2-1~debian.12~bookworm docker-buildx-plugin docker-compose-plugin \
    && rm -rf /var/lib/apt/lists/* \
    && curl https://rclone.org/install.sh | bash

ARG NIXPACKS_VERSION=1.41.0
RUN curl -sSL https://nixpacks.com/install.sh -o install.sh \
    && chmod +x install.sh \
    && ./install.sh \
    && rm install.sh

ARG RAILPACK_VERSION=0.15.4
RUN curl -sSL https://railpack.com/install.sh | bash

COPY --from=buildpacksio/pack:0.40.11 /usr/local/bin/pack /usr/local/bin/pack

COPY --from=prod-deps /prod/app/node_modules ./node_modules
COPY --from=prod-deps /prod/app/package.json ./package.json
COPY --from=build /usr/src/app/apps/dokploy/dist ./dist
COPY --from=build /usr/src/app/apps/dokploy/dist-server ./dist-server
COPY --from=build /usr/src/app/apps/dokploy/drizzle ./drizzle
COPY apps/dokploy/.env.production.example ./.env

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=5 \
  CMD curl -fs http://localhost:3000/api/trpc/settings.health || exit 1

# tini reaps HEALTHCHECK child processes that Node (as PID 1) leaves defunct.
ENTRYPOINT ["/usr/bin/tini", "--"]

CMD ["sh", "-c", "node -r dotenv/config dist-server/wait-for-postgres.mjs && node -r dotenv/config dist-server/migration.mjs && exec node -r dotenv/config dist-server/server.mjs"]
