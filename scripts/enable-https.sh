#!/usr/bin/env sh
# Usage: ./scripts/enable-https.sh example.com you@example.com
# Point the domain's A record at this server first, and keep port 80 open.
set -eu
cd "$(dirname "$0")/.."

DOMAIN=${1:?usage: enable-https.sh <domain> <email>}
EMAIL=${2:?usage: enable-https.sh <domain> <email>}

mkdir -p certbot/www certbot/conf
docker run --rm \
  -v "$PWD/certbot/www:/var/www/certbot" \
  -v "$PWD/certbot/conf:/etc/letsencrypt" \
  certbot/certbot certonly --webroot -w /var/www/certbot \
  -d "$DOMAIN" --email "$EMAIL" --agree-tos --no-eff-email --non-interactive

sed "s/__DOMAIN__/$DOMAIN/g" nginx/https.conf.template > nginx/conf.d/site.conf
sed -i.bak \
  -e "s|^COOKIE_SECURE=.*|COOKIE_SECURE=true|" \
  -e "s|^SITE_DOMAIN=.*|SITE_DOMAIN=$DOMAIN|" .env && rm -f .env.bak

docker compose up -d --force-recreate app nginx
echo "HTTPS is on: https://$DOMAIN"
