#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
. "$root/server/scripts/service-env.sh"
account="${SERVICE_ACCOUNT:-realness-proxy@$project.iam.gserviceaccount.com}"
stage="$(node "$root/tools/control/scripts/stage.js" service proxy)"
models_name="${MODELS_MACHINE:-realness-gpu}"
models_zone="${MODELS_ZONE:-us-central1-a}"
models_host="$(gcloud compute instances describe "$models_name" --zone "$models_zone" --project "$project" --format='value(networkInterfaces[0].networkIP)')"
models_phones="${MODELS_PHONES:-+16282281824}"
SERVICE_ACCOUNT="$account" GATE_HALO_NAME="$models_name" GATE_HALO_ZONE="$models_zone" \
  bash "$root/server/gate/scripts/wake-access.sh" "${1:-}"

secrets="MODEL_PASS_SECRET=MODEL_PASS_SECRET:latest,OPENROUTER_API_KEY=OPENROUTER_API_KEY:latest"
if gcloud secrets describe STRIPE_SECRET_KEY --project "$project" > /dev/null 2>&1 &&
  gcloud secrets describe STRIPE_WEBHOOK_SECRET --project "$project" > /dev/null 2>&1; then
  secrets="$secrets,STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest"
  echo "payments: on"
else
  echo "payments: off (run server/proxy/scripts/stripe-setup.js)"
fi

if gcloud secrets describe OPERATOR_SECRET --project "$project" > /dev/null 2>&1; then
  secrets="$secrets,OPERATOR_SECRET=OPERATOR_SECRET:latest"
  echo "usage report: on"
else
  echo "usage report: off (add OPERATOR_SECRET to turn it on)"
fi

traces=""
if [ -n "${OTEL_EXPORTER_OTLP_ENDPOINT:-}" ]; then
  traces="@OTEL_EXPORTER_OTLP_ENDPOINT=$OTEL_EXPORTER_OTLP_ENDPOINT"
  echo "traces: on ($OTEL_EXPORTER_OTLP_ENDPOINT)"
else
  echo "traces: off (set OTEL_EXPORTER_OTLP_ENDPOINT to send spans)"
fi

gcloud run deploy realness-proxy \
  --project "$project" --region "$region" --source "$stage" \
  --service-account "$account" --build-service-account "projects/$project/serviceAccounts/$account" \
  --network default --subnet default --vpc-egress private-ranges-only \
  --timeout 300 \
  --set-env-vars "^@^IDENTITY_PROJECT=$identity@PINS_BUCKET=$bucket@ORIGINS=$origins$traces@MODELS_HOST=$models_host@MODELS_ZONE=$models_zone@MODELS_MACHINE=$models_name@MODELS_PHONES=$models_phones" \
  --set-secrets "$secrets" \
  --min-instances 0 \
  --allow-unauthenticated --quiet
