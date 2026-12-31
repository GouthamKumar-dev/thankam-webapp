#!/usr/bin/env bash
# Safe Staging Rollback Script (SP-F04 / SP-F07 / SP-F08)
# Ordinary rollback NEVER executes destructive database drops (`pg_restore --clean`)
# or filesystem deletions.
# Supported Levels:
#   1: Feature Containment (disable QUOTATION_PRESENTATION_FOUNDATION=false & restart API)
#   2: Forward Correction Readiness (read-only diagnostics + DB preflight without mutation)
#   3: Compatible Application Rollback (schema-verified versioned release symlink swap)
#   4: Service Freeze & Incident Assessment (maintenance 503 + stop API; preserve state)

set -euo pipefail
umask 027

LEVEL=""
APP_ROOT="${APP_ROOT:-/opt/thankam-events-staging}"
ENV_FILE="${ENV_FILE:-/etc/thankam-events-staging/thankam-api-staging.env}"
API_SERVICE="${API_SERVICE:-thankam-api-staging.service}"
EXPECTED_DB="${EXPECTED_DB:-thankam_events_staging}"
PREV_RELEASE_DIR="${PREV_RELEASE_DIR:-}"
LOCK_FILE="${LOCK_FILE:-/var/lib/thankam-events-staging/run/ops.lock}"
MAINTENANCE_FLAG="${MAINTENANCE_FLAG:-/var/lib/thankam-events-staging/run/maintenance.flag}"
DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --level=*) LEVEL="${arg#*=}" ;;
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --prev-release=*) PREV_RELEASE_DIR="${arg#*=}" ;;
    --lock-file=*) LOCK_FILE="${arg#*=}" ;;
    --maintenance-flag=*) MAINTENANCE_FLAG="${arg#*=}" ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Unsupported or prohibited argument in safe rollback: $arg" >&2; exit 64 ;;
  esac
done

if [[ -z "$LEVEL" || ! "$LEVEL" =~ ^[1-4]$ ]]; then
  echo "Usage: $0 --level=[1|2|3|4] [--prev-release=...] [--dry-run]" >&2
  exit 64
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[Staging Rollback] DRY RUN MODE: safe non-destructive Level $LEVEL validated for $API_SERVICE."
  exit 0
fi

# Enforce explicit staging identities (SP-F07)
if [[ "$API_SERVICE" != "thankam-api-staging.service" || "$EXPECTED_DB" != "thankam_events_staging" ]]; then
  echo "[Staging Rollback] Refusing action: explicit staging identity required." >&2
  exit 2
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[Staging Rollback] Missing ENV_FILE: $ENV_FILE" >&2
  exit 2
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

if [[ "${NODE_ENV:-}" != "staging" ]]; then
  echo "[Staging Rollback] Refusing action: NODE_ENV='${NODE_ENV:-}' != staging." >&2
  exit 2
fi

mkdir -p "$(dirname "$LOCK_FILE")" "$(dirname "$MAINTENANCE_FLAG")"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[Staging Rollback] Another staging operation already holds $LOCK_FILE." >&2
  exit 3
fi

case "$LEVEL" in
  1)
    echo "[Level 1 — Feature Containment] Setting QUOTATION_PRESENTATION_FOUNDATION=false and restarting $API_SERVICE..."
    if grep -q '^QUOTATION_PRESENTATION_FOUNDATION=' "$ENV_FILE"; then
      sed -i 's/^QUOTATION_PRESENTATION_FOUNDATION=.*/QUOTATION_PRESENTATION_FOUNDATION=false/' "$ENV_FILE"
    else
      printf '\nQUOTATION_PRESENTATION_FOUNDATION=false\n' >>"$ENV_FILE"
    fi
    systemctl restart "$API_SERVICE"
    sleep 2
    curl -fsS "http://127.0.0.1:${API_PORT:-4010}/api/health" >/dev/null
    ;;

  2)
    echo "[Level 2 — Forward Correction Readiness] Collecting read-only preflight + service status..."
    systemctl status "$API_SERVICE" --no-pager || true
    if [[ -x "$APP_ROOT/current/deploy/scripts/staging-db-preflight.mjs" || -f "$APP_ROOT/current/deploy/scripts/staging-db-preflight.mjs" ]]; then
      node "$APP_ROOT/current/deploy/scripts/staging-db-preflight.mjs" \
        --mode=post-migrate \
        --env-file="$ENV_FILE" \
        --expected-db="$EXPECTED_DB"
    fi
    echo "[Level 2] Diagnostics complete. Deploy validated forward-fix build via staging-deploy.sh."
    ;;

  3)
    : "${PREV_RELEASE_DIR:?--prev-release=/opt/thankam-events-staging/releases/<id> is required for Level 3}"
    REAL_PREV="$(readlink -f "$PREV_RELEASE_DIR" 2>/dev/null || true)"
    REAL_RELEASES="$(readlink -f "$APP_ROOT/releases")"
    if [[ -z "$REAL_PREV" || ! -d "$REAL_PREV" || "$REAL_PREV" != "$REAL_RELEASES/"* ]]; then
      echo "[Level 3] Target release must be an existing directory inside $REAL_RELEASES." >&2
      exit 2
    fi
    if [[ ! -f "$REAL_PREV/apps/api/dist/main.js" || ! -f "$REAL_PREV/apps/web/dist/index.html" ]]; then
      echo "[Level 3] Target release lacks built API/Web artifacts: $REAL_PREV" >&2
      exit 2
    fi

    echo "[Level 3] Verifying database schema compatibility with target release migrations..."
    node "$REAL_PREV/deploy/scripts/staging-db-preflight.mjs" \
      --mode=post-migrate \
      --env-file="$ENV_FILE" \
      --expected-db="$EXPECTED_DB"

    echo "[Level 3 — Compatible Application Rollback] Switching current -> $REAL_PREV..."
    systemctl stop "$API_SERVICE"
    ln -sfn "$REAL_PREV" "$APP_ROOT/current"
    nginx -t
    systemctl reload nginx
    systemctl start "$API_SERVICE"
    sleep 2
    curl -fsS "http://127.0.0.1:${API_PORT:-4010}/api/health" >/dev/null
    ;;

  4)
    echo "[Level 4 — Service Freeze & Incident Assessment] Placing maintenance flag and stopping $API_SERVICE..."
    echo "freeze-$(date -u +%Y%m%dT%H%M%SZ)" >"$MAINTENANCE_FLAG"
    systemctl stop "$API_SERVICE" || true
    echo "[Level 4] Database and storage preserved intact. Escalate to separately authorized Coordinated Disaster Recovery if restore is needed."
    ;;
esac

echo "[Staging Rollback] Safe Level $LEVEL finished."
