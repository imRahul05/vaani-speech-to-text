# Vaani in one image: the Node app, the built web UI and whisper.cpp's whisper-server (CPU build).
# On a Mac, running natively (`pnpm start`) is much faster because whisper.cpp then uses the GPU (Metal);
# Docker on a Mac cannot. Use this image for Linux servers or to try the app quickly.

# 1. Build the React web app
FROM node:22-slim AS web
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY web ./web
RUN pnpm build

# 2. Build whisper.cpp's HTTP server from source
FROM debian:bookworm-slim AS whisper
ARG WHISPER_CPP_REF=master
RUN apt-get update && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_CPP_REF} https://github.com/ggml-org/whisper.cpp /whisper.cpp \
  && cmake -S /whisper.cpp -B /whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  && cmake --build /whisper.cpp/build --config Release -j --target whisper-server

# 3. Runtime
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /whisper.cpp/build/bin/whisper-server /usr/local/bin/whisper-server
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile && pnpm store prune
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY test/fixtures ./test/fixtures
COPY --from=web /app/web/dist ./web/dist
# Model files live in volumes so they are downloaded once.
RUN mkdir -p /app/models /app/.models && chown node:node /app/models /app/.models
VOLUME ["/app/models", "/app/.models"]
EXPOSE 3000
USER node
# Download the whisper.cpp model on the first start (skipped once it is there), then run the app.
CMD ["sh", "-c", "if [ \"${STT_PROVIDER:-whisper-cpp}\" = whisper-cpp ] && [ -z \"$WHISPER_CPP_URL\" ]; then node scripts/setup-whisper.js --yes --skip-check || exit 1; fi; exec node src/server.js"]
