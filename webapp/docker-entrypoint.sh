#!/bin/sh
# Start the Node PDF-renderer sidecar (shared rendering code with the web UI),
# then run the Vapor app in the foreground.
node /app/renderer-server.mjs &
exec /app/App serve --hostname 0.0.0.0 --port 8080
