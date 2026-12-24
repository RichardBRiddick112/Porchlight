#!/bin/sh
# Starts Porchlight on a Mac or Linux computer: sh start.sh
cd "$(dirname "$0")" || exit 1
docker info >/dev/null 2>&1 || { echo "Docker isn't running. Start it, then try again."; exit 1; }
docker compose up -d --build || exit 1
echo "Porchlight is running. Open http://localhost:8300"
