# Dockerfile for DevContainer
FROM node:26.15.1-bookworm-slim

# Install essential packages
RUN apt-get update && apt-get install -y \
    curl \
    bash \
    git \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Set up PNPM
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@10.34.9

# Create workspace directory
WORKDIR /workspaces/dokploy

# Set up user permissions
USER node