#!/bin/sh
# Build the public pages against the hosted Sworn service and publish them with the rest of hosting/public.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
api=${SWORN_PUBLIC_API:-https://34.133.165.139.sslip.io}
cd "$root/apps/web"
VITE_SWORN_API="$api" npx vite build
rm -rf "$root/hosting/public/assets"
cp -R dist/assets "$root/hosting/public/assets"
cp dist/index.html dist/favicon.svg "$root/hosting/public/"
cd "$root/hosting" && vercel deploy --prod --yes >/dev/null
echo "published https://usesworn.vercel.app (API $api)"
