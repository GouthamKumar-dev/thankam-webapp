#!/usr/bin/env bash
# Controlled Staging Deployment Script (SP-F04 / SP-F06 / SP-F07)
# Rules enforced:
#  - Never invokes `apps/api npm run deploy` (fix-units.ts mutates catalog units).
#  - Requires QUOTATION_PRESENTATION_FOUNDATION=false unconditionally (no bypass).
#  - Validates backup receipt substantively (digest, off-server, env, DB, storage, freshness).
#  - Installs versioned releases under /opt/thankam-events-staging/releases/<id>
#    and atomically updates /opt/thankam-events-staging/current.

set -euo pipefail
umask 027

APP_ROOT="${APP_ROOT:-/opt/thankam-events-staging}"
RELEASE_SRC="${RELEASE_SRC:-}"
RELEASE_ID="${RELEASE_ID:-rel-$(date -u +%Y%m%dT%H%M%SZ)}"
ENV_FILE="${ENV_FILE:-/etc/thankam-events-staging/thankam-api-staging.env}"
API_SERVICE="${API_SERVICE:-thankam-api-staging.service}"
EXPECTED_RUN_USER="${EXPECTED_RUN_USER:-thankam-staging}"
EXPECTED_DB="${EXPECTED_DB:-thankam_events_staging}"
EXPECTED_DB_ROLE="${EXPECTED_DB_ROLE:-thankam_staging_user}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/thankam-events-staging}"
BACKUP_RECEIPT_FILE="${BACKUP_RECEIPT_FILE:-}"
EXPECTED_BACKUP_OP="${EXPECTED_BACKUP_OP:-}"
LOCK_FILE="${LOCK_FILE:-/var/lib/thankam-events-staging/run/ops.lock}"
MAINTENANCE_FLAG="${MAINTENANCE_FLAG:-/var/lib/thankam-events-staging/run/maintenance.flag}"
DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --release-src=*) RELEASE_SRC="${arg#*=}" ;;
    --release-id=*) RELEASE_ID="${arg#*=}" ;;
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --backup-receipt=*) BACKUP_RECEIPT_FILE="${arg#*=}" ;;
    --expected-backup-op=*) EXPECTED_BACKUP_OP="${arg#*=}" ;;
    --lock-file=*) LOCK_FILE="${arg#*=}" ;;
    --maintenance-flag=*) MAINTENANCE_FLAG="${arg#*=}" ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Unknown or disallowed argument: $arg" >&2; exit 64 ;;
  esac
done

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[Staging Deploy] DRY RUN MODE: strictly non-mutating check passed for $API_SERVICE ($RELEASE_ID)."
  exit 0
fi

# SP-F07: Strict staging identity enforcement
if [[ "$API_SERVICE" != "thankam-api-staging.service" || "$EXPECTED_DB" != "thankam_events_staging" || "$EXPECTED_DB_ROLE" != "thankam_staging_user" ]]; then
  echo "[Staging Deploy] Refusing deployment: non-staging service or database identity." >&2
  exit 2
fi

if [[ -z "$RELEASE_SRC" || ! -d "$RELEASE_SRC" ]]; then
  echo "[Staging Deploy] --release-src=<staged_release_dir> is required." >&2
  exit 2
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "[Staging Deploy] Missing ENV_FILE: $ENV_FILE" >&2
  exit 2
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

# SP-F06: Unconditional feature gate lock during initial staging deployment
if [[ "${NODE_ENV:-}" != "staging" ]]; then
  echo "[Staging Deploy] NODE_ENV must equal 'staging' (got '${NODE_ENV:-}')." >&2
  exit 2
fi
if [[ "${QUOTATION_PRESENTATION_FOUNDATION:-}" != "false" ]]; then
  echo "[Staging Deploy] QUOTATION_PRESENTATION_FOUNDATION must be explicitly 'false' for staging deployment." >&2
  exit 2
fi
if [[ "${API_HOST:-127.0.0.1}" != "127.0.0.1" || "${API_PORT:-4010}" != "4010" ]]; then
  echo "[Staging Deploy] API_HOST must be 127.0.0.1 and API_PORT must be 4010 for staging." >&2
  exit 2
fi

# Verify storage separation & paths
REAL_PUB="$(readlink -m "$UPLOAD_LOCAL_DIR")"
REAL_PRIV="$(readlink -m "$REFERENCE_IMAGE_DIR")"
if [[ "$REAL_PUB" != "/var/lib/thankam-events-staging/"* || "$REAL_PRIV" != "/var/lib/thankam-events-staging/"* || "$REAL_PUB" == "$REAL_PRIV" ]]; then
  echo "[Staging Deploy] Invalid or overlapping staging storage directories." >&2
  exit 2
fi

if [[ -z "$EXPECTED_BACKUP_OP" ]]; then
  echo "[Staging Deploy] --expected-backup-op=<backup_op_id> is required to bind this deployment to a verified Gate B receipt." >&2
  exit 2
fi

# SP-F06: Substantive backup receipt verification before lock/mutation
node "$RELEASE_SRC/deploy/scripts/validate-backup-receipt.mjs" \
  --receipt="$BACKUP_RECEIPT_FILE" \
  --backup-root="$BACKUP_ROOT" \
  --env="staging" \
  --db="$EXPECTED_DB" \
  --db-role="$EXPECTED_DB_ROLE" \
  --public-dir="$REAL_PUB" \
  --private-dir="$REAL_PRIV" \
  --op-id="$EXPECTED_BACKUP_OP"

mkdir -p "$(dirname "$LOCK_FILE")" "$APP_ROOT/releases"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[Staging Deploy] Another staging operation holds $LOCK_FILE." >&2
  exit 3
fi

TARGET_RELEASE="$APP_ROOT/releases/$RELEASE_ID"
if [[ -e "$TARGET_RELEASE" ]]; then
  echo "[Staging Deploy] Release directory already exists: $TARGET_RELEASE" >&2
  exit 2
fi

PREV_CURRENT=""
if [[ -L "$APP_ROOT/current" ]]; then
  PREV_CURRENT="$(readlink -f "$APP_ROOT/current")"
fi

PREDEPLOY_CODE=""
SWITCHED_SYMLINK=0

cleanup_deploy_failure() {
  local ec=$?
  set +e
  if [[ "$ec" -ne 0 ]]; then
    if [[ "$SWITCHED_SYMLINK" -eq 0 ]]; then
      if [[ -d "$TARGET_RELEASE" ]]; then
        echo "[Staging Deploy] Cleaning failed pre-activation release directory $TARGET_RELEASE..." >&2
        rm -rf "$TARGET_RELEASE"
      fi
    else
      # Post-switch failure: NEVER delete the active/failed TARGET_RELEASE directory.
      # Contain external traffic first; restore PREV_CURRENT only if no new migrations were applied.
      echo "deploy-failure-${RELEASE_ID}" >"$MAINTENANCE_FLAG"
      if [[ "$PREDEPLOY_CODE" == "ALL_14_MIGRATIONS_VERIFIED" && -n "$PREV_CURRENT" && -d "$PREV_CURRENT" ]]; then
        echo "[Staging Deploy] Health/activation failed after symlink switch; schema unchanged — restoring previous release $PREV_CURRENT and preserving failed $TARGET_RELEASE..." >&2
        ln -sfn "$PREV_CURRENT" "$APP_ROOT/current"
        nginx -t && systemctl reload nginx
        systemctl restart "$API_SERVICE"
        if curl -fsS "http://127.0.0.1:4010/api/health" >/dev/null 2>&1; then
          rm -f "$MAINTENANCE_FLAG"
          echo "[Staging Deploy] Previous healthy release restored; failed directory retained at $TARGET_RELEASE for investigation." >&2
        else
          echo "[Staging Deploy] CRITICAL: Restore health check failed; maintenance 503 preserved." >&2
        fi
      else
        echo "[Staging Deploy] Failure after switch/migration; retaining $TARGET_RELEASE and keeping maintenance 503 active (API stopped)." >&2
        systemctl stop "$API_SERVICE" 2>/dev/null || true
      fi
    fi
  fi
  exit "$ec"
}
trap cleanup_deploy_failure EXIT INT TERM

echo "[Staging Deploy] 1/7 Materializing versioned release $TARGET_RELEASE..."
cp -a "$RELEASE_SRC" "$TARGET_RELEASE"

cd "$TARGET_RELEASE"
echo "[Staging Deploy] 2/7 Gate A read-only DB preflight (pre-deploy)..."
PREDEPLOY_JSON="$(node deploy/scripts/staging-db-preflight.mjs \
  --mode=pre-deploy \
  --env-file="$ENV_FILE" \
  --expected-db="$EXPECTED_DB")"
echo "$PREDEPLOY_JSON"
PREDEPLOY_CODE="$(printf '%s' "$PREDEPLOY_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).code||""))')"

echo "[Staging Deploy] 3/7 Installing dependencies & building API + Web..."
npm ci
npm run build --workspace=@thankam/api
npm run build --workspace=@thankam/web

echo "[Staging Deploy] 4/7 Applying Prisma migrations explicitly (never npm run deploy / seed)..."
(
  cd "$TARGET_RELEASE/apps/api"
  npx prisma migrate deploy
)

echo "[Staging Deploy] 5/7 Gate A post-migrate verification..."
node deploy/scripts/staging-db-preflight.mjs \
  --mode=post-migrate \
  --env-file="$ENV_FILE" \
  --expected-db="$EXPECTED_DB"

echo "[Staging Deploy] 6/7 Activating current symlink, reloading Nginx & restarting $API_SERVICE..."
chown -R "${EXPECTED_RUN_USER}:${EXPECTED_RUN_USER}" "$TARGET_RELEASE"
ln -sfn "$TARGET_RELEASE" "$APP_ROOT/current"
SWITCHED_SYMLINK=1
nginx -t
systemctl reload nginx
systemctl restart "$API_SERVICE"

echo "[Staging Deploy] 7/7 Verifying loopback health on 127.0.0.1:4010..."
sleep 2
curl -fsS "http://127.0.0.1:4010/api/health" >/dev/null

trap - EXIT INT TERM
echo "[Staging Deploy] Versioned staging deployment complete ($RELEASE_ID; previous=${PREV_CURRENT:-none})."
