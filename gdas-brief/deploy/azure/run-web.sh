#!/usr/bin/env bash
# Starts the web server on the public node image: installs nginx, fills in the proxy settings and serves the built screens.
# Environment: API_UPSTREAM_URL, API_HOST, S3_PUBLIC_HOST, API_GATEWAY_SECRET (the API answers only calls carrying it).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends nginx gettext-base
rm -f /etc/nginx/sites-enabled/default /etc/nginx/conf.d/default.conf
envsubst '${API_UPSTREAM_URL} ${API_HOST} ${S3_PUBLIC_HOST} ${API_GATEWAY_SECRET}' < /web/nginx.azure.conf.template > /etc/nginx/conf.d/default.conf
rm -rf /usr/share/nginx/html
mv /web/dist /usr/share/nginx/html
nginx -t
exec nginx -g 'daemon off;'
