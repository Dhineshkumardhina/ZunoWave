#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-status}"
PROFILE_ARGS=()
if [[ "${2:-}" == "--full" ]]; then
  PROFILE_ARGS=(--profile app)
fi

case "$ACTION" in
  up)
    docker compose "${PROFILE_ARGS[@]}" up -d --build
    ;;
  down)
    docker compose "${PROFILE_ARGS[@]}" down
    ;;
  migrate)
    docker compose --profile app run --rm migrate
    ;;
  status)
    docker compose "${PROFILE_ARGS[@]}" ps
    ;;
  reset)
    if [[ "${2:-}" != "--confirm-destroy" && "${3:-}" != "--confirm-destroy" ]]; then
      echo "ERROR: Destructive reset requires --confirm-destroy." >&2
      exit 1
    fi
    read -r -p "Type 'DESTROY-ZUNOWAVE-LOCAL' to confirm wiping all local volumes: " CONFIRM
    if [[ "$CONFIRM" != "DESTROY-ZUNOWAVE-LOCAL" ]]; then
      echo "Reset aborted."
      exit 1
    fi
    docker compose --profile app down -v --remove-orphans
    ;;
  *)
    echo "Usage: $0 {up|down|migrate|status|reset} [--full] [--confirm-destroy]" >&2
    exit 1
    ;;
esac
