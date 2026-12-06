#!/usr/bin/env bash
# Creates .env with fresh random secrets.
#
# Safe to run on a live stream: you type the /admin password yourself with
# hidden input, and nothing secret is ever printed.
set -eu
cd "$(dirname "$0")/.."

if [ -f .env ]; then
  echo ".env already exists; delete it first if you want new secrets." >&2
  exit 1
fi

rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }

while :; do
  printf 'Choose your /admin password (typing is hidden, 12+ letters, numbers, . _ -): '
  IFS= read -rs ADMIN_PASSWORD || exit 1; echo
  printf 'Type it again: '
  IFS= read -rs CONFIRM || exit 1; echo

  if [ "${#ADMIN_PASSWORD}" -lt 12 ]; then
    echo "Too short: use at least 12 characters." >&2
  elif [ -n "$(printf '%s' "$ADMIN_PASSWORD" | tr -d 'A-Za-z0-9._-')" ]; then
    echo "Use only letters, numbers, dot, underscore and dash." >&2
  elif [ "$ADMIN_PASSWORD" != "$CONFIRM" ]; then
    echo "The two entries don't match." >&2
  else
    break
  fi
done

# Values reach awk through the environment, so no character is ever
# interpreted as shell or sed syntax.
export GEN_ADMIN_PASSWORD="$ADMIN_PASSWORD"
export GEN_SECRET_KEY="$(rand 48)"
export GEN_POSTGRES_PASSWORD="$(rand 32)"
export GEN_UMAMI_APP_SECRET="$(rand 48)"
export GEN_UMAMI_ADMIN_PASSWORD="$(rand 32)"

umask 077
awk '
  /^[A-Z_]+=/ {
    key = substr($0, 1, index($0, "=") - 1)
    if (("GEN_" key) in ENVIRON) { print key "=" ENVIRON["GEN_" key]; next }
  }
  { print }
' .env.example > .env

echo "Wrote .env (permissions 600). No secrets were printed."
