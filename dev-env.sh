#!/bin/sh
# Example local setup (needs a PostgreSQL server):  createdb swiftroute
export DATABASE_URL=${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/swiftroute}
export SESSION_SECRET=${SESSION_SECRET:-dev-secret-change-me}
export DISPATCHER_PASSWORD=${DISPATCHER_PASSWORD:-admin123}
exec node server.js
