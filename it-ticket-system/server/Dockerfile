FROM node:20-bookworm-slim

WORKDIR /app

# Copy only package manifests first for better layer caching.
COPY mcp-password-reset/package*.json ./mcp-password-reset/
COPY rag-kit/package*.json ./rag-kit/
COPY it-ticket-system/server/package*.json ./it-ticket-system/server/

# Install deps per package.
RUN cd /app/mcp-password-reset && npm ci
RUN cd /app/rag-kit && npm ci

# Copy source
COPY mcp-password-reset ./mcp-password-reset
COPY rag-kit ./rag-kit
COPY it-ticket-system ./it-ticket-system

# Build libraries and prepare server runtime
RUN cd /app/mcp-password-reset && npm run build
RUN cd /app/rag-kit && npm run build
RUN cd /app/it-ticket-system/server && npm ci && npm run build:libs && npx prisma generate

ENV NODE_ENV=production
ENV PORT=8000
ENV DEV_HTTP=1

EXPOSE 8000
WORKDIR /app/it-ticket-system/server

# Ensure schema is applied before serving traffic.
CMD ["sh", "-c", "npx prisma migrate deploy && npm run start"]
