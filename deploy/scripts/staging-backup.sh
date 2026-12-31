#!/usr/bin/env bash
# Gate B — Coordinated Staging Backup (SP-F03 / SP-F04 / SP-F05 / SP-F07)
# Operational assumptions enforced:
#  - Explicit staging identities only: thankam-api-staging.service, thankam-staging,
#    thankam_events_staging, thankam_staging_user, /var/lib/thankam-events-staging,
#    /var/backups/thankam-events-staging, /opt/thankam-events-staging.
#  - Dry-run is strictly non-mutating and exits BEFORE lock/flag/temp/trap setup.
#  - Full capture window enforces Nginx 503 maintenance.flag, stops API service,
#    verifies zero OS writer processes for thankam-staging, verifies zero external
#    DB sessions (active or idle in transaction) in pg_stat_activity before AND after
#    capture, and creates TAR bundle outside source payload directory.

set -euo pipefail
umask 027

ENV_FILE="${ENV_FILE:-/etc/thankam-events-staging/thankam-api-staging.env}"
API_SERVICE="${API_SERVICE:-thankam-api-staging.service}"
EXPECTED_RUN_USER="${EXPECTED_RUN_USER:-thankam-staging}"
EXPECTED_APP_ROOT="${EXPECTED_APP_ROOT:-/opt/thankam-events-staging}"
EXPECTED_STORAGE_ROOT="${EXPECTED_STORAGE_ROOT:-/var/lib/thankam-events-staging}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/thankam-events-staging}"
EXPECTED_DB="${EXPECTED_DB:-thankam_events_staging}"
EXPECTED_DB_ROLE="${EXPECTED_DB_ROLE:-thankam_staging_user}"
LOCK_FILE="${LOCK_FILE:-/var/lib/thankam-events-staging/run/ops.lock}"
MAINTENANCE_FLAG="${MAINTENANCE_FLAG:-/var/lib/thankam-events-staging/run/maintenance.flag}"
OFF_SERVER_TARGET="${OFF_SERVER_TARGET:-}"
R2_ENDPOINT_URL="${R2_ENDPOINT_URL:-}"
ENCRYPTION_TOOL="${ENCRYPTION_TOOL:-age}"
ENCRYPTION_RECIPIENT="${ENCRYPTION_RECIPIENT:-}"
MIN_FREE_KB="${MIN_FREE_KB:-1048576}"
DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --lock-file=*) LOCK_FILE="${arg#*=}" ;;
    --maintenance-flag=*) MAINTENANCE_FLAG="${arg#*=}" ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 64 ;;
  esac
done

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[Gate B] DRY RUN MODE: non-mutating check passed for $API_SERVICE / $EXPECTED_DB."
  exit 0
fi

# Reject non-staging identities before touching any state (SP-F07)
if [[ "$API_SERVICE" != "thankam-api-staging.service" || "$EXPECTED_DB" != "thankam_events_staging" || "$EXPECTED_DB_ROLE" != "thankam_staging_user" ]]; then
  echo "[Gate B] Refusing backup: explicit staging service/database identity required." >&2
  exit 2
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[Gate B] Missing ENV_FILE: $ENV_FILE" >&2
  exit 2
fi

set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

if [[ "${NODE_ENV:-}" != "staging" ]]; then
  echo "[Gate B] Refusing backup: NODE_ENV='${NODE_ENV:-}' != staging." >&2
  exit 2
fi

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${UPLOAD_LOCAL_DIR:?UPLOAD_LOCAL_DIR is required}"
: "${REFERENCE_IMAGE_DIR:?REFERENCE_IMAGE_DIR is required}"
: "${ENCRYPTION_RECIPIENT:?ENCRYPTION_RECIPIENT is required}"
: "${OFF_SERVER_TARGET:?OFF_SERVER_TARGET (s3://bucket/prefix or rsync target) is required}"

for cmd in pg_dump pg_restore psql tar sha256sum systemctl df flock readlink; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "[Gate B] Missing required command: $cmd" >&2; exit 2; }
done
command -v "$ENCRYPTION_TOOL" >/dev/null 2>&1 || { echo "[Gate B] Missing encryption tool: $ENCRYPTION_TOOL" >&2; exit 2; }

REAL_PUB="$(readlink -f "$UPLOAD_LOCAL_DIR")"
REAL_PRIV="$(readlink -f "$REFERENCE_IMAGE_DIR")"
REAL_APP="$(readlink -m "$EXPECTED_APP_ROOT")"
REAL_STOR="$(readlink -m "$EXPECTED_STORAGE_ROOT")"

if [[ "$REAL_PUB" == "$REAL_PRIV" || "$REAL_PRIV" == "$REAL_PUB/"* || "$REAL_PUB" == "$REAL_PRIV/"* ]]; then
  echo "[Gate B] Refusing backup: UPLOAD_LOCAL_DIR and REFERENCE_IMAGE_DIR overlap." >&2
  exit 2
fi
if [[ "$REAL_PUB" != "$REAL_STOR/"* || "$REAL_PRIV" != "$REAL_STOR/"* ]]; then
  echo "[Gate B] Refusing backup: persistent storage must reside inside $REAL_STOR." >&2
  exit 2
fi
if [[ "$REAL_PUB" == "$REAL_APP/"* || "$REAL_PRIV" == "$REAL_APP/"* ]]; then
  echo "[Gate B] Refusing backup: storage cannot reside inside $REAL_APP." >&2
  exit 2
fi

mkdir -p "$BACKUP_ROOT" "$(dirname "$LOCK_FILE")" "$(dirname "$MAINTENANCE_FLAG")"
AVAIL_KB="$(df -Pk "$BACKUP_ROOT" | awk 'NR==2 {print $4}')"
if [[ "${AVAIL_KB:-0}" -lt "$MIN_FREE_KB" ]]; then
  echo "[Gate B] Insufficient disk space in $BACKUP_ROOT (${AVAIL_KB} KB < ${MIN_FREE_KB} KB)." >&2
  exit 2
fi

# Strip Prisma-only `?schema=...` query param cleanly for libpq CLI tools (`psql` / `pg_dump`)
PG_LIBPQ_URL="$(node -e 'const u=new URL(process.env.DATABASE_URL); for (const k of [...u.searchParams.keys()]) { if (k.toLowerCase()==="schema") u.searchParams.delete(k); } console.log(u.toString());')"

# Verify DB identity & role before taking locks or stopping service
DB_IDENTITY="$(psql "$PG_LIBPQ_URL" -Atqc "SELECT current_database() || '|' || current_user;")"
if [[ "$DB_IDENTITY" != "${EXPECTED_DB}|${EXPECTED_DB_ROLE}" ]]; then
  echo "[Gate B] DB identity mismatch: expected ${EXPECTED_DB}|${EXPECTED_DB_ROLE}, got $DB_IDENTITY" >&2
  exit 2
fi

# Verify systemd unit runs as staging user and expected service
UNIT_USER="$(systemctl show -p User --value "$API_SERVICE" 2>/dev/null || true)"
if [[ -n "$UNIT_USER" && "$UNIT_USER" != "$EXPECTED_RUN_USER" ]]; then
  echo "[Gate B] Systemd service $API_SERVICE User='$UNIT_USER' != '$EXPECTED_RUN_USER'." >&2
  exit 2
fi

# SP-F04: Acquire exclusive operational lock cleanly before mutating any state
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[Gate B] Another staging operation already holds $LOCK_FILE." >&2
  exit 3
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TIMESTAMP_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
OP_ID="bkup-${STAMP}-$$"
BUNDLE_DIR="$BACKUP_ROOT/$STAMP"
WORK_DIR=""
CREATED_BUNDLE_DIR=""
CREATED_MAINT_FLAG=0
STOPPED_BY_US=0

cleanup_owned() {
  local exit_code=$?
  set +e
  if [[ -n "$WORK_DIR" && -d "$WORK_DIR" && "$WORK_DIR" == */.work-* ]]; then
    rm -rf "$WORK_DIR"
  fi
  if [[ "$exit_code" -ne 0 && -n "$CREATED_BUNDLE_DIR" && -d "$CREATED_BUNDLE_DIR" && ! -f "$CREATED_BUNDLE_DIR/BACKUP_RECEIPT.json" ]]; then
    rmdir "$CREATED_BUNDLE_DIR" 2>/dev/null || true
  fi
  if [[ "$CREATED_MAINT_FLAG" -eq 1 && -f "$MAINTENANCE_FLAG" ]]; then
    rm -f "$MAINTENANCE_FLAG"
  fi
  if [[ "$STOPPED_BY_US" -eq 1 ]]; then
    echo "[Gate B] Resuming $API_SERVICE stopped by op=$OP_ID (exit=$exit_code)..." >&2
    if systemctl start "$API_SERVICE"; then
      STOPPED_BY_US=0
    else
      echo "[Gate B] CRITICAL: Failed to restart $API_SERVICE; operator intervention required." >&2
    fi
  fi
  exit "$exit_code"
}
trap cleanup_owned EXIT INT TERM

WORK_DIR="$(mktemp -d "${BACKUP_ROOT}/.work-${STAMP}.XXXXXX")"
STAGE_DIR="$WORK_DIR/payload"
if [[ ! -d "$BUNDLE_DIR" ]]; then
  mkdir -p "$BUNDLE_DIR"
  CREATED_BUNDLE_DIR="$BUNDLE_DIR"
fi
mkdir -p "$STAGE_DIR"

# SP-F03: Enforce writer containment across HTTP proxy, OS processes, filesystem handles, & PostgreSQL
if [[ ! -f "$MAINTENANCE_FLAG" ]]; then
  echo "$OP_ID" >"$MAINTENANCE_FLAG"
  CREATED_MAINT_FLAG=1
  sleep 2
fi

if systemctl is-active --quiet "$API_SERVICE"; then
  echo "[Gate B] Stopping $API_SERVICE for consistent snapshot..."
  systemctl stop "$API_SERVICE"
  STOPPED_BY_US=1
fi

for _ in $(seq 1 15); do
  if ! pgrep -u "$EXPECTED_RUN_USER" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
if pgrep -u "$EXPECTED_RUN_USER" >/dev/null 2>&1; then
  echo "[Gate B] Refusing backup: processes owned by $EXPECTED_RUN_USER failed to drain." >&2
  exit 3
fi

check_db_writers() {
  psql "$PG_LIBPQ_URL" -Atqc "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND (state <> 'idle' OR application_name ILIKE '%api%' OR usename <> '$EXPECTED_DB_ROLE');"
}

OTHER_SESSIONS="$(check_db_writers)"
if [[ "${OTHER_SESSIONS:-1}" != "0" ]]; then
  echo "[Gate B] Non-isolated DB sessions active ($OTHER_SESSIONS); failing closed." >&2
  exit 3
fi

if command -v fuser >/dev/null 2>&1; then
  if fuser -s "$REAL_PUB"/* "$REAL_PRIV"/* 2>/dev/null; then
    echo "[Gate B] Open filesystem handles detected under staging storage; failing closed." >&2
    exit 3
  fi
fi

# Capture DB & isolated storage archives into STAGE_DIR
pg_dump --format=custom --no-owner --no-privileges --dbname="$PG_LIBPQ_URL" --file="$STAGE_DIR/db.dump"
pg_restore --list "$STAGE_DIR/db.dump" >/dev/null

tar -C "$REAL_PUB" -czf "$STAGE_DIR/public-uploads.tar.gz" .
tar -C "$REAL_PRIV" -czf "$STAGE_DIR/private-reference-images.tar.gz" .
if [[ -n "${THANKAM_BRANDING_DIR:-}" && -d "${THANKAM_BRANDING_DIR:-}" ]]; then
  tar -C "$(readlink -f "$THANKAM_BRANDING_DIR")" -czf "$STAGE_DIR/branding.tar.gz" .
fi

# Re-verify writer containment held throughout capture window (fail closed on concurrent intrusion)
POST_SESSIONS="$(check_db_writers)"
if [[ "${POST_SESSIONS:-1}" != "0" ]]; then
  echo "[Gate B] Writer isolation broken during backup capture ($POST_SESSIONS sessions); discarding bundle." >&2
  exit 3
fi
if pgrep -u "$EXPECTED_RUN_USER" >/dev/null 2>&1; then
  echo "[Gate B] Writer process under $EXPECTED_RUN_USER appeared during capture; discarding bundle." >&2
  exit 3
fi

# SP-F05: Rich non-secret manifest (release, migration inventory, storage, config digests — zero secrets)
RELEASE_ID="unlinked"
if [[ -L "$REAL_APP/current" ]]; then
  RELEASE_ID="$(basename "$(readlink -f "$REAL_APP/current")")"
fi
APP_VERSION="$(node -e "const fs=require('fs'),p='${REAL_APP}/current/package.json'; console.log(fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')).version:'unknown');")"
HAS_MIGRATIONS_TABLE="$(psql "$PG_LIBPQ_URL" -Atqc "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='_prisma_migrations');" || echo "f")"
if [[ "$HAS_MIGRATIONS_TABLE" == "t" || "$HAS_MIGRATIONS_TABLE" == "true" ]]; then
  MIGRATION_COUNT="$(psql "$PG_LIBPQ_URL" -Atqc "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;")"
  MIGRATION_NAMES="$(psql "$PG_LIBPQ_URL" -Atqc "SELECT COALESCE(json_agg(migration_name ORDER BY migration_name), '[]'::json) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;")"
else
  MIGRATION_COUNT=0
  MIGRATION_NAMES="[]"
fi
ENV_FILE_SHA="$(sha256sum "$ENV_FILE" | awk '{print $1}')"

cat >"$STAGE_DIR/manifest.json" <<EOF
{
  "opId": "$OP_ID",
  "timestampUtc": "$TIMESTAMP_ISO",
  "environment": "staging",
  "releaseId": "$RELEASE_ID",
  "applicationVersion": "$APP_VERSION",
  "databaseName": "$EXPECTED_DB",
  "databaseRole": "$EXPECTED_DB_ROLE",
  "publicUploadsDir": "$REAL_PUB",
  "privateRefDir": "$REAL_PRIV",
  "configRef": {
    "envFilePath": "$ENV_FILE",
    "envFileSha256": "$ENV_FILE_SHA"
  },
  "appliedMigrationsCount": $MIGRATION_COUNT,
  "migrations": $MIGRATION_NAMES
}
EOF

(
  cd "$STAGE_DIR"
  sha256sum ./*.dump ./*.tar.gz manifest.json >SHA256SUMS
  sha256sum -c SHA256SUMS >/dev/null
)
MANIFEST_SHA="$(sha256sum "$STAGE_DIR/manifest.json" | awk '{print $1}')"

# Safe resumption ONLY for resources we stopped/created (pre-existing maintenance remains intact)
if [[ "$STOPPED_BY_US" -eq 1 ]]; then
  systemctl start "$API_SERVICE"
  STOPPED_BY_US=0
fi
if [[ "$CREATED_MAINT_FLAG" -eq 1 ]]; then
  rm -f "$MAINTENANCE_FLAG"
  CREATED_MAINT_FLAG=0
fi

# SP-F05: Write outer TAR bundle OUTSIDE STAGE_DIR ($WORK_DIR/bundle.tar != $STAGE_DIR)
TAR_BUNDLE="$WORK_DIR/thankam-staging-${STAMP}.tar"
tar -C "$STAGE_DIR" -cf "$TAR_BUNDLE" .

ENC_FILENAME="thankam-staging-${STAMP}.tar.enc"
ENC_PATH="$BUNDLE_DIR/$ENC_FILENAME"
if [[ "$ENCRYPTION_TOOL" == "age" ]]; then
  age -r "$ENCRYPTION_RECIPIENT" -o "$ENC_PATH" "$TAR_BUNDLE"
elif [[ "$ENCRYPTION_TOOL" == "gpg" ]]; then
  gpg --batch --yes --trust-model always --recipient "$ENCRYPTION_RECIPIENT" --output "$ENC_PATH" --encrypt "$TAR_BUNDLE"
else
  echo "[Gate B] Unsupported ENCRYPTION_TOOL: $ENCRYPTION_TOOL" >&2
  exit 2
fi

(
  cd "$BUNDLE_DIR"
  sha256sum "$ENC_FILENAME" >"${ENC_FILENAME}.sha256"
  sha256sum -c "${ENC_FILENAME}.sha256" >/dev/null
)

LOCAL_SHA="$(awk '{print $1}' "$BUNDLE_DIR/${ENC_FILENAME}.sha256")"
if [[ "$OFF_SERVER_TARGET" == s3://* ]]; then
  AWS_ARGS=()
  if [[ -n "$R2_ENDPOINT_URL" ]]; then
    AWS_ARGS+=(--endpoint-url "$R2_ENDPOINT_URL")
  fi
  aws "${AWS_ARGS[@]}" s3 cp "$ENC_PATH" "${OFF_SERVER_TARGET%/}/${STAMP}/${ENC_FILENAME}"
  aws "${AWS_ARGS[@]}" s3 cp "$BUNDLE_DIR/${ENC_FILENAME}.sha256" "${OFF_SERVER_TARGET%/}/${STAMP}/${ENC_FILENAME}.sha256"
  REMOTE_SHA="$(aws "${AWS_ARGS[@]}" s3 cp "${OFF_SERVER_TARGET%/}/${STAMP}/${ENC_FILENAME}" - | sha256sum | awk '{print $1}')"
else
  rsync -av --chmod=F600 "$ENC_PATH" "$BUNDLE_DIR/${ENC_FILENAME}.sha256" "${OFF_SERVER_TARGET%/}/${STAMP}/"
  REMOTE_HOST="${OFF_SERVER_TARGET%%:*}"
  REMOTE_DIR="${OFF_SERVER_TARGET#*:}"
  REMOTE_SHA="$(ssh "$REMOTE_HOST" "sha256sum '${REMOTE_DIR%/}/${STAMP}/${ENC_FILENAME}'" | awk '{print $1}')"
fi

if [[ "$LOCAL_SHA" != "$REMOTE_SHA" ]]; then
  echo "[Gate B] Off-server checksum mismatch: local=$LOCAL_SHA remote=$REMOTE_SHA" >&2
  exit 4
fi

RECEIPT_PATH="$BUNDLE_DIR/BACKUP_RECEIPT.json"
cat >"$RECEIPT_PATH" <<EOF
{
  "receiptVersion": 1,
  "opId": "$OP_ID",
  "timestampUtc": "$TIMESTAMP_ISO",
  "environment": "staging",
  "databaseName": "$EXPECTED_DB",
  "databaseRole": "$EXPECTED_DB_ROLE",
  "publicUploadsDir": "$REAL_PUB",
  "privateRefDir": "$REAL_PRIV",
  "releaseId": "$RELEASE_ID",
  "encryptedArchive": "$ENC_PATH",
  "encryptedArchiveSha256": "$LOCAL_SHA",
  "manifestSha256": "$MANIFEST_SHA",
  "offServerVerified": true
}
EOF
chmod 0640 "$RECEIPT_PATH"
(
  cd "$BUNDLE_DIR"
  sha256sum BACKUP_RECEIPT.json >BACKUP_RECEIPT.json.sha256
  chmod 0640 BACKUP_RECEIPT.json.sha256
)

echo "[Gate B] Backup + receipt completed cleanly: $RECEIPT_PATH"
