# syntax=docker/dockerfile:1
# Dockerfile for DevContainer
FROM node:24.22.1-bookworm-slim

RUN rm -f /etc/apt/apt.conf.d/docker-clean \
	&& echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
	--mount=type=cache,target=/var/lib/apt,sharing=locked \
	apt-get update && apt-get install -y --no-install-recommends \
	curl \
	bash \
	git \
	python3 \
	make \
	g++ \
	pkg-config \
	libsecret-1-dev

# Set up PNPM
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

# Create workspace directory
WORKDIR /workspaces/dokploy

# Set up user permissions
USER node