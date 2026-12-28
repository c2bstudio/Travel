#!/bin/sh
# Dumps the database, keeps 7 days on the server and, if BACKUP_S3 is set (s3://bucket/path), copies it there.
set -eu
PATH="$PATH:/usr/local/bin:/snap/bin" # cron starts with a short list; the AWS CLI is in one of these
cd "$(dirname "$0")"
dir=${BACKUP_DIR:-/var/backups/trailmate}
umask 077
mkdir -p "$dir"
file="$dir/trailmate-$(date +%F-%H%M%S)-$$.dump" # two runs at once never share a file
trap 'rm -f "$file.part"' EXIT # a failed dump leaves nothing behind
docker compose exec -T db pg_dump -U postgres -Fc trailmate > "$file.part"
mv "$file.part" "$file"
# before the upload: an upload that keeps failing must not fill the disk
find "$dir" -name 'trailmate-*.dump' -mtime +6 -delete # +6: find counts whole days, so this is 7 days old
echo "saved $file"
if [ -n "${BACKUP_S3:-}" ]; then
  aws s3 cp --only-show-errors "$file" "$BACKUP_S3/"
fi
