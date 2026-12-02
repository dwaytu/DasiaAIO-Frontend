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

# Stage 2: Serve the app with a simple server
FROM node:22-alpine

WORKDIR /app

# Install serve package to serve the static files
RUN npm install -g serve

# Copy built app from builder stage
COPY --from=builder /app/app-dist ./app-dist

# Expose port (Railway uses dynamic port from $PORT)
EXPOSE 3000

# Start the app (serve only needs port number)
CMD ["/bin/sh", "-c", "serve -s app-dist -l ${PORT:-3000}"]
