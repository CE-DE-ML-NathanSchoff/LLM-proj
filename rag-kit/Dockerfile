# RAG MCP — stdio. Mount a volume for RAG_INDEX_PATH in production.
# Example:
#   docker build -t rag-kit-mcp ./rag-kit
#   docker run -i --rm -v %CD%\rag-data:/data -e RAG_INDEX_PATH=/data/index.json -e OPENAI_API_KEY=... rag-kit-mcp

FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Default index inside container (override with volume + RAG_INDEX_PATH)
ENV RAG_INDEX_PATH=/data/rag-index.json
CMD ["node", "dist/mcp/index.js"]
