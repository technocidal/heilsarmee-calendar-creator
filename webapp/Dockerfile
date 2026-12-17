# Multi-stage build: compile Vapor app, ship slim runtime with Public/ assets
FROM swift:6.4-jammy AS build
WORKDIR /build
COPY Package.swift Package.resolved* ./
RUN swift package resolve
COPY . .
RUN swift build -c release --product App --static-swift-stdlib

FROM swift:6.4-jammy-slim
# Node.js 20 runs the PDF-renderer sidecar (renderer-server.mjs) so the MCP
# generate_pdf tool uses the exact same pdf-render.mjs code as the web UI.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
    && curl -fsSL https://nodejs.org/dist/v20.19.0/node-v20.19.0-linux-x64.tar.xz \
       | tar -xJ -C /usr/local --strip-components=1 \
    && apt-get remove -y curl xz-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /build/.build/release/App /app/App
COPY --from=build /build/Public /app/Public
COPY --from=build /build/renderer-server.mjs /app/renderer-server.mjs
COPY package.json package-lock.json* /app/
RUN npm ci --omit=dev --no-audit --no-fund
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh
EXPOSE 8080
CMD ["/app/docker-entrypoint.sh"]
