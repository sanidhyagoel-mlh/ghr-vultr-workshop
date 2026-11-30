#!/usr/bin/env sh
# Creates .env with fresh random secrets. Prints the admin password once.
set -eu
cd "$(dirname "$0")/.."

if [ -f .env ]; then
  echo ".env already exists; delete it first if you want new secrets." >&2
  exit 1
fi

rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }

ADMIN_PASSWORD=$(rand 24)
sed \
  -e "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=${ADMIN_PASSWORD}|" \
  -e "s|^SECRET_KEY=.*|SECRET_KEY=$(rand 48)|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand 32)|" \
  -e "s|^UMAMI_APP_SECRET=.*|UMAMI_APP_SECRET=$(rand 48)|" \
  -e "s|^UMAMI_ADMIN_PASSWORD=.*|UMAMI_ADMIN_PASSWORD=$(rand 32)|" \
  .env.example > .env
chmod 600 .env

echo "Wrote .env"
echo "Your /admin password: ${ADMIN_PASSWORD}"
