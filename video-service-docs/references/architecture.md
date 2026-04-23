# references/architecture.md — Docker & Service Architecture

## Core principles

Every service is a Docker container. No service runs on the host machine. Local development and production use the same images — only environment variables and volume mounts differ.

---

## Docker image standards

### Base images (pinned versions)

```dockerfile
# Node services
FROM node:20.11-alpine3.19

# Nginx
FROM nginx:1.25-alpine

# Postgres (managed, not custom)
# Use the official image directly in docker-compose

# FFmpeg (for transcoder)
FROM node:20.11-alpine3.19
RUN apk add --no-cache ffmpeg
```

Always pin the full version (`20.11-alpine3.19`, not `20-alpine`). The `latest` tag is forbidden.

---

## Multi-stage builds

All Node.js services use multi-stage builds:

```dockerfile
# Build stage
FROM node:20.11-alpine3.19 AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Production stage
FROM node:20.11-alpine3.19 AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist
COPY --chown=node:node . .
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1
CMD ["node", "dist/index.js"]
```

---

## .dockerignore (required in every service)

```
node_modules/
dist/
.env
*.log
.git/
coverage/
*.test.ts
README.md
```

---

## docker-compose.yml structure

```yaml
version: '3.9'

networks:
  video_net:
    driver: bridge

volumes:
  postgres_data:
  redis_data:
  minio_data:

services:
  db:
    image: postgres:16.2-alpine
    environment:
      POSTGRES_DB: videodb
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes:
      - postgres_data:/var/lib/postgresql/data
      - ./services/db/init.sql:/docker-entrypoint-initdb.d/init.sql
    networks: [video_net]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d videodb"]
      interval: 10s
      timeout: 5s
      retries: 5

  redis:
    image: redis:7.2-alpine
    command: redis-server --appendonly yes
    volumes:
      - redis_data:/data
    networks: [video_net]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 3

  minio:
    image: minio/minio:RELEASE.2024-03-15T01-07-19Z
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: ${S3_ACCESS_KEY}
      MINIO_ROOT_PASSWORD: ${S3_SECRET_KEY}
    volumes:
      - minio_data:/data
    networks: [video_net]
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:9000/minio/health/live"]
      interval: 15s
      timeout: 5s
      retries: 3

  api:
    build:
      context: ./services/api
      target: production
    env_file: .env
    depends_on:
      db:    { condition: service_healthy }
      redis: { condition: service_healthy }
      minio: { condition: service_healthy }
    networks: [video_net]
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:3000/health"]
      interval: 30s
      start_period: 15s
      retries: 3

  transcoder:
    build:
      context: ./services/transcoder
      target: production
    env_file: .env
    depends_on:
      db:    { condition: service_healthy }
      redis: { condition: service_healthy }
      minio: { condition: service_healthy }
    networks: [video_net]
    # No port exposed — worker only

  player:
    build:
      context: ./services/player
    networks: [video_net]
    # Serves static embed page on port 8080

  nginx:
    build:
      context: ./services/nginx
    ports:
      - "80:80"
      - "443:443"
    depends_on: [api, player]
    networks: [video_net]
    volumes:
      - ./certs:/etc/nginx/certs:ro   # mount TLS certs in production
```

---

## docker-compose.dev.yml (local dev overrides)

```yaml
version: '3.9'
services:
  api:
    build:
      target: builder      # use build stage, not production
    command: npx ts-node-dev src/index.ts
    volumes:
      - ./services/api/src:/app/src  # live reload
    ports:
      - "3000:3000"        # expose API directly for testing

  player:
    ports:
      - "8080:8080"        # expose player directly

  minio:
    ports:
      - "9000:9000"        # expose MinIO API
      - "9001:9001"        # expose MinIO console
```

Run locally with:
```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

---

## Startup order and healthchecks

Services must start in this order:
1. `db`, `redis`, `minio` (infrastructure)
2. `api`, `transcoder` (depend on infrastructure being healthy)
3. `nginx`, `player` (depend on api being healthy)

Use `depends_on` with `condition: service_healthy` — never `condition: service_started`.

---

## Nginx reverse proxy routing

```nginx
# /embed/:id → player:8080
location /embed/ {
    proxy_pass http://player:8080;
}

# /hls/ → minio:9000 (direct MinIO proxy for HLS segments)
location /hls/ {
    proxy_pass http://minio:9000/videos-bucket/hls/;
    # Add CORS headers for video streaming
    add_header Access-Control-Allow-Origin *;
    add_header Cache-Control "public, max-age=31536000";
}

# /api/ → api:3000
location /api/ {
    proxy_pass http://api:3000;
    client_max_body_size 2g;   # allow large uploads
}
```

---

## Networking rules

- All containers communicate via container name (not IP)
- Only `nginx` is exposed to the host
- `minio` console (9001) is only exposed in dev, never in production
- Containers must NOT use `host` network mode
- Use the shared `video_net` bridge for all services

---

## Production checklist

Before deploying to production:
- [ ] All image versions pinned
- [ ] No ports except 80/443 exposed
- [ ] `.env` file not in the image (use Docker secrets or env injection)
- [ ] Volumes backed up
- [ ] Healthchecks passing on all services
- [ ] MinIO bucket policy set to public-read for `hls/` prefix only
