# Stage 1: Build the React+Vite app
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies (npm ci for deterministic builds)
COPY package*.json ./
RUN npm ci

# Accept build-time env vars (Railway injects these as Docker build args)
ARG VITE_API_BASE_URL=https://backend-production-0c47.up.railway.app
ARG VITE_APP_VERSION
ARG VITE_ALLOW_INSECURE_LOCAL_API=false
ARG VITE_VAPID_PUBLIC_KEY=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_ALLOW_INSECURE_LOCAL_API=${VITE_ALLOW_INSECURE_LOCAL_API}
ENV VITE_VAPID_PUBLIC_KEY=${VITE_VAPID_PUBLIC_KEY}

# Build the app
COPY . .
RUN VITE_APP_VERSION="${VITE_APP_VERSION:-$(node -p 'require("./package.json").version')}" npm run build
RUN node scripts/configure-production-web.mjs

# Stage 2: Serve the web build with its production response policy
FROM node:22-alpine

WORKDIR /app

RUN apk upgrade --no-cache \
    && npm install --global --ignore-scripts --no-audit --no-fund serve@14.2.8 \
    && rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx

# Copy built app from builder stage
COPY --from=builder /app/app-dist ./app-dist
COPY --from=builder /app/serve.json ./serve.json
USER node

# Expose port (Railway uses dynamic port from $PORT)
EXPOSE 3000

CMD ["/bin/sh", "-c", "exec serve --no-port-switching --no-clipboard -s app-dist --config /app/serve.json -l ${PORT:-3000}"]
