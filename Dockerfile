# ---------------------
# Dependencies
# ---------------------
FROM node:26-trixie-slim AS deps

WORKDIR /usr/src/app

# Native build tools for @discordjs/opus, bufferutil, zlib-sync, better-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Skip downloading bundled Chrome during npm ci; runtime uses system chromium
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package*.json ./

RUN --mount=type=cache,target=/root/.npm npm ci

# ---------------------
# Build
# ---------------------
FROM deps AS builder

WORKDIR /usr/src/app

COPY tsconfig.json ./
COPY src ./src

RUN npm run build && npm prune --omit=dev

# ---------------------
# Runtime
# ---------------------
FROM node:26-trixie-slim

ENV NODE_ENV=production
ENV PATH="/opt/venv/bin:$PATH"
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /usr/src/app

# python3 + venv: ffmpeg-normalize & youtube-dl-exec (yt-dlp)
# ffmpeg: audio playback & normalization
# chromium + fonts-liberation: puppeteer runtime without root cache issues
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    ffmpeg \
    chromium \
    fonts-liberation \
    ca-certificates \
    && python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir ffmpeg-normalize \
    && rm -rf /var/lib/apt/lists/*

COPY --chown=node:node --from=builder /usr/src/app/node_modules ./node_modules
COPY --chown=node:node --from=builder /usr/src/app/built ./built
COPY --chown=node:node package*.json ./
COPY --chown=node:node build.sql ./

USER node

CMD ["node", "built/bot.js"]