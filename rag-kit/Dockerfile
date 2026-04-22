# Build the image:
# docker build -t password-reset-mcp .

# ==========================================
# STAGE 1: Builder
# Compiles the TypeScript code
# ==========================================
FROM mcr.microsoft.com/playwright:v1.44.1-jammy AS builder

WORKDIR /app

# Install ALL dependencies (including devDependencies needed for TS build)
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source code and build it
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ==========================================
# STAGE 2: Production
# The final, lean container
# ==========================================
FROM mcr.microsoft.com/playwright:v1.44.1-jammy

WORKDIR /app

# Install ONLY production dependencies
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# Copy the compiled JS from the builder stage
COPY --from=builder /app/dist ./dist

# Lock in production mode
ENV NODE_ENV=production

# Execute the MCP server over stdio
CMD ["node", "dist/index.js"]