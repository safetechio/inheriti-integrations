#!/bin/sh
set -eu
: "${INHERITI_PLAN_ID:?Set INHERITI_PLAN_ID}"
: "${INHERITI_FIELD_SELECTOR:?Set INHERITI_FIELD_SELECTOR}"
exec inheriti secrets exec "$INHERITI_PLAN_ID" --automation \
  --env "MAILCHIMP_API_KEY=$INHERITI_FIELD_SELECTOR" --output inherit -- \
  node "$(dirname "$0")/digest.mjs"
