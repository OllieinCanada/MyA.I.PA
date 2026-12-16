#!/usr/bin/env bash
set -euo pipefail

image=${1:?Pass the built worker image}
network=call-review-smoke-$$
database=$network-db
worker=$network-worker

cleanup() {
  docker container stop "$worker" "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create --internal "$network" >/dev/null
docker run --rm --detach --name "$database" --network "$network" \
  --env POSTGRES_PASSWORD=synthetic-only --env POSTGRES_DB=call_review postgres:16 >/dev/null

for attempt in {1..30}; do
  if docker exec "$database" pg_isready -q -U postgres -d call_review; then break; fi
  sleep 1
done

docker exec -i "$database" psql -v ON_ERROR_STOP=1 -U postgres -d call_review <<'SQL'
CREATE TABLE "RuntimeStore" (
  key text PRIMARY KEY,
  data jsonb NOT NULL,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);
INSERT INTO "RuntimeStore" (key,data)
VALUES ('call-repair-review:v1:synthetic-smoke',
  jsonb_build_object('state','queued','review',jsonb_build_object(
    'version',1,'day',to_char(now(),'YYYY-MM-DD'),'signals',jsonb_build_array('repeated_prompt'))));
SQL

docker run --rm --detach --name "$worker" --network "$network" \
  --env "DATABASE_URL=postgresql://postgres:synthetic-only@$database:5432/call_review" "$image" >/dev/null

for attempt in {1..60}; do
  state=$(docker exec "$database" psql -At -U postgres -d call_review -c \
    "SELECT data->>'state' FROM \"RuntimeStore\" WHERE key='call-repair-review:v1:synthetic-smoke'")
  case "$state" in
    ready)
      docker exec "$database" psql -At -U postgres -d call_review -c \
        "SELECT (data->'draft') ?& array['hypothesis','proposedFix','regressionTest'] FROM \"RuntimeStore\"" | grep -qx t
      echo 'Self-hosted draft verified using synthetic data and no external model connection.'
      exit 0 ;;
    unavailable)
      echo 'The bundled model did not return a valid draft.' >&2
      exit 1 ;;
  esac
  sleep 2
done
echo 'Timed out waiting for the local model draft.' >&2
exit 1
