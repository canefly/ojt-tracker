#!/usr/bin/env bash
# Copies the source to the server and rebuilds the container. Data and backups on the server are untouched.
set -euo pipefail
[ -f "$(dirname "$0")/.deploy.env" ] && . "$(dirname "$0")/.deploy.env"
: "${HOST:?set HOST=user@server in .deploy.env}"
: "${DIR:?set DIR=/path/on/server in .deploy.env}"
cd "$(dirname "$0")"
ssh "$HOST" "mkdir -p $DIR/data $DIR/backups"
tar czf - --exclude=node_modules --exclude=dist --exclude=.git --exclude=data --exclude=backups \
  Dockerfile docker-compose.yml .dockerignore server web docs | ssh "$HOST" "cd $DIR && tar xzf -"
ssh "$HOST" "cd $DIR && docker compose up -d --build && docker compose ps"
