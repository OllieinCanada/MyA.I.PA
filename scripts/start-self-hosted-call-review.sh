#!/usr/bin/env bash
set -euo pipefail

/opt/llama/llama-server -m /opt/call-review.gguf \
  --host 127.0.0.1 --port 48164 --threads 1 --ctx-size 4096 --no-webui --log-disable &
model_pid=$!
node scripts/run-self-hosted-call-review.js &
worker_pid=$!

stop_processes() {
  kill -TERM "$worker_pid" "$model_pid" 2>/dev/null || true
  wait "$worker_pid" "$model_pid" 2>/dev/null || true
}
trap 'stop_processes; exit 0' SIGTERM SIGINT
trap stop_processes EXIT
wait -n "$model_pid" "$worker_pid"
