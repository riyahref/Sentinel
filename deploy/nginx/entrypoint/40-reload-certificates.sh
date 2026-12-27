#!/bin/sh
# Run by the nginx image before nginx starts. Picks up renewed certificates without a restart.
while sleep 6h; do nginx -s reload; done &
