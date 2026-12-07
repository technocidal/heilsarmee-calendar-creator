# Multi-stage build: compile Vapor app, ship slim runtime with Public/ assets
FROM swift:6.4-jammy AS build
WORKDIR /build
COPY Package.swift Package.resolved* ./
RUN swift package resolve
COPY . .
RUN swift build -c release --product App --static-swift-stdlib

FROM swift:6.4-jammy-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /build/.build/release/App /app/App
COPY --from=build /build/Public /app/Public
EXPOSE 8080
CMD ["./App", "serve", "--hostname", "0.0.0.0", "--port", "8080"]
