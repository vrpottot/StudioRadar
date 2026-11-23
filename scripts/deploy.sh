#!/usr/bin/env bash
# Install dependencies and check Supabase before stopping the service.
set -Eeuo pipefail
umask 077
release=$(realpath "$1")
app=${2:-/var/www/studioradar}
backup_dir=${3:-/var/backups/studioradar}
backup_ready=0
service_stopped=0
mkdir -p "$app" "$backup_dir"
backup="$backup_dir/$(date -u +%Y%m%dT%H%M%SZ)-$$.tar.gz"

finish() {
  status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    if [ "$backup_ready" = 1 ]; then
      echo 'Deployment failed; restoring previous files.'
      tar -xzf "$backup" -C "$app"
    fi
    if [ "$service_stopped" = 1 ]; then systemctl restart studioradar || true; fi
  fi
  rm -rf "$release"
  exit "$status"
}
trap finish EXIT

(cd "$release/backend" && npm ci --omit=dev)
(cd "$release/ai" && npm ci --omit=dev)

# Existing server must have its own PostgreSQL DATABASE_URL; never ship secrets.
STUDIORADAR_ENV_FILE="$app/backend/.env" node "$release/backend/scripts/check-db.js"
# Reject missing access configuration before taking the existing service offline.
STUDIORADAR_ENV_FILE="$app/backend/.env" node --input-type=module -e "await import('file://'+process.argv[1]+'/backend/src/config/index.js'); const {createAuth}=await import('file://'+process.argv[1]+'/backend/src/auth.js'); createAuth({token:process.env.APP_ACCESS_TOKEN});" "$release"

systemctl stop studioradar
service_stopped=1
# Existing code, dependencies, keys and runtime data can all be restored together.
tar -czf "$backup" -C "$app" backend ai frontend
backup_ready=1

# Any remaining legacy server data is imported and checked while writers are stopped.
if [ -f "$app/backend/leads.json" ] || [ -f "$app/backend/pipelines.json" ] || [ -f "$app/backend/settings.json" ]; then
  STUDIORADAR_ENV_FILE="$app/backend/.env" node "$release/backend/scripts/migrate-json.js" --source-dir "$app/backend" --remove-files
fi

cp -a "$release/backend/." "$app/backend/"
cp -a "$release/ai/." "$app/ai/"
cp -a "$release/frontend/." "$app/frontend/"
# .env remains the server's configuration. Never write provider keys from source code.
nginx -t
systemctl restart studioradar
for attempt in $(seq 1 15); do
  if systemctl is-active --quiet studioradar && curl -fsS http://127.0.0.1:8001/ > /dev/null; then
    service_stopped=0
    echo 'StudioRadar deployment and API health check succeeded.'
    echo "Backup: $backup"
    exit 0
  fi
  sleep 2
done
echo 'Backend did not become healthy.' >&2
exit 1
