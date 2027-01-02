#!/bin/sh
# Run by the nginx image at start-up (docker/web.Dockerfile). Certbot renews the certificate in its own container, and nginx
# keeps using the old one until it is told to reload. Certificates are renewed 30 days early, so once a day is plenty.
while :; do
  sleep 24h
  nginx -s reload
done &
