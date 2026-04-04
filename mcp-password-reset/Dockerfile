# Playwright + Chromium. Build: docker build -t password-reset-mcp .
# Run (stdio): docker run -i --rm -e SMTP_HOST=... password-reset-mcp

FROM mcr.microsoft.com/playwright:v1.44.1-jammy

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

ENV NODE_ENV=production
CMD ["node", "dist/index.js"]
