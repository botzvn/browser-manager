#!/bin/sh
set -e

# If .env does not exist, copy the example configuration as default
if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    echo "⚙️  Initializing default configuration from .env.example..."
    cp .env.example .env
  else
    echo "⚠️  No .env or .env.example found. Running with system environment variables only."
  fi
fi

# Execute the CMD passed to the container
exec "$@"
