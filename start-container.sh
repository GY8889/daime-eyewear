#!/bin/sh
set -eu

if [ "$(id -u)" = "0" ]; then
    install -d -o node -g node "${DATA_DIR:-/data}"
    exec gosu node "$@"
fi
exec "$@"
