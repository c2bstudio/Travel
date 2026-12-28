# One Lightsail server

The API, PostgreSQL with PostGIS and HTTPS on one machine. Nothing here creates or pays for anything.

**Not ready for real users yet:**

- No email service is wired in. On any address other than this computer the server refuses to send, so **sign-up and password reset do not work**: the app says to check your email, and nothing arrives. For the same reason, **after losing the server nobody can sign in again**: a restore without the live database clears every password.
- The encrypted-message store can be filled by anyone who can reach the server (security audit, not fixed).
- `npm run apk` builds the app for a server on your Wi-Fi. A build for this server is still to do.

## You do these (they cost money or need your account)

1. AWS account, with a budget alert.
2. Lightsail instance: Mumbai, Ubuntu 24.04, 1 GB. Attach a static IP.
3. Lightsail firewall: allow 80 and 443 (TCP) and 443 (UDP). Limit 22 to your own address.
4. A domain, with an A record for the API name pointing at the static IP.

## First start, on the server

Add swap (building on 1 GB needs it) and install Docker with its compose plugin ([Docker's Ubuntu guide](https://docs.docker.com/engine/install/ubuntu/)):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

```bash
git clone https://github.com/c2bstudio/Travel.git && cd Travel/deploy
cp .env.example .env && chmod 600 .env
```

Fill in `.env` (it says how to make each value), then:

```bash
sudo docker compose up -d --build
sudo docker compose ps
curl https://YOUR-DOMAIN/healthz
```

`{"ok":true}` means HTTPS, API and database work. Load the places (Goa by default):

```bash
sudo docker compose exec api node --import tsx src/import-osm.ts
```

The app needs the public half of the server key, as `EXPO_PUBLIC_SERVER_KEY` when it is built:

```bash
grep '^SERVER_RSA_PRIVATE_KEY=' .env | cut -d= -f2- | base64 -d | openssl pkey -pubout | base64 -w0
```

## Update

```bash
git pull && sudo docker compose up -d --build
```

## Backups

Run one by hand, then every night (`sudo crontab -e`):

```bash
sudo sh backup.sh
```

```
15 2 * * * sh /home/ubuntu/Travel/deploy/backup.sh >> /var/log/trailmate-backup.log 2>&1
```

A copy on the same server does not survive losing it. Make a private S3 bucket with a lifecycle rule that deletes objects after 90 days, install the AWS CLI, give root (`sudo aws configure`) a key that may only upload to that bucket (`s3:PutObject`, which is all `backup.sh` uses), and add `BACKUP_S3=s3://your-bucket/db` in front of the cron command. Lightsail's automatic snapshots are a second copy.

The server's key cannot read the bucket. To get a backup back, download it with your own AWS sign-in (the S3 console) and copy it to the server with `scp`. Try that once, before you need it.

## Restore

This replaces the database with the backup. A backup also brings back what was revoked after it was made, so before the copy goes live `after-restore.sh` signs everyone out, removes passkeys, emailed links and trip invites, repeats member removals and trip and account deletions from the live database's log, and keeps only the passwords the live database has now. An account without one uses "forgot password", which needs the email service. If someone broke in, the live database cannot be trusted either: use `sh after-restore.sh none` in place of `sh after-restore.sh` below. It keeps no password, and it only lists what the live log would remove, because an intruder could have written to that log. The commands always stop there; see "After a break-in" below for the rest. Reviews and saved places deleted after the backup do come back. Do not restore a backup older than a year: the audit log, which says what to repeat, is kept that long. A new owner taken from the live database has to enter their UPI ID again. A backup made by anything older than this guide is not covered: its member removals and trip deletions were never logged, so treat it as having no live database.

**With no live database** (a new server, or a lost one) there is nothing to repeat from: every password is cleared, and removed members and deleted accounts and trips return. First close the server to the public with `sudo docker compose stop caddy` (the first start opened it). End the commands below with `docker compose up -d api` instead, and run `docker compose up -d` only after you have checked trip members and deletions.

On a new server, do the first start above, then open a root shell in the `deploy` folder (the backups are readable by root only):

```bash
sudo -s
```

If the `trailmate` database itself is missing, make an empty one first: `sql -c 'CREATE DATABASE trailmate' && docker compose up -d api` (run the two `f=` and `sql()` lines below before it).

Name the backup. The app is stopped first, so nothing is written that the restore would leave behind. The file is loaded into a second database, and the two are swapped only if all of it loaded. Each step runs only if the one before it worked:

```bash
f=/var/backups/trailmate/FILE.dump
sql() { docker compose exec -T db psql -U postgres -v ON_ERROR_STOP=1 "$@"; }
docker compose stop api &&
sql -c 'DROP DATABASE IF EXISTS trailmate_new' -c 'CREATE DATABASE trailmate_new' &&
docker compose exec -T db pg_restore -U postgres -d trailmate_new --exit-on-error < "$f" &&
sh after-restore.sh &&
sql -c 'ALTER DATABASE trailmate RENAME TO trailmate_old; ALTER DATABASE trailmate_new RENAME TO trailmate' &&
docker compose up -d
```

**After a break-in**, the commands above end at `sh after-restore.sh none`. Read the list it prints: what would be removed, and who would receive which trip. Leave `trailmate_new` as it is. If the list is right, apply it with the code under it and put the copy live. A wrong or outdated code stops before the swap:

```bash
sh after-restore.sh none CODE &&
sql -c 'ALTER DATABASE trailmate RENAME TO trailmate_old; ALTER DATABASE trailmate_new RENAME TO trailmate' &&
docker compose up -d
```

If the list is false, do not apply it. The copy then still has the members, trips and accounts that were removed after the backup, so keep the server closed (`docker compose stop caddy`), run only the last two lines above with `docker compose up -d api` in place of the last one, and open it after you have checked them. Do the same if `none` says the live database could not be read: there is then no list to apply.

The swap refuses while a `trailmate_old` from an earlier restore exists. Remove it (`sql -c 'DROP DATABASE trailmate_old'`) only when you no longer need it.

What to do if it stops depends on where. `sql -c '\l trailmate*'` shows which databases exist.

- **Before the swap** (no `trailmate_old` from this run): `trailmate` is the database you had. `docker compose up -d` brings the app back on it.
- **After the swap** (only the last command failed): `trailmate` is now the restored copy and `trailmate_old` the one you had. Read `docker compose logs`, fix the cause and run `docker compose up -d` again.

`trailmate_old` stays as a safety copy. This guide has no steps for switching back to it: it still holds what has been revoked since. Once the app checks out, remove it with `sql -c 'DROP DATABASE trailmate_old'`.

The database logins are kept outside the database, so the first start must come before the restore.

`.env` is not in the backup. Keep a copy of it somewhere safe, off the server, and put it back before the first start on a new server. With a new `SERVER_RSA_PRIVATE_KEY`, apps already installed cannot connect.

## Behind Cloudflare

The request limits count by the address Caddy sees. With Cloudflare's proxy switched on that is Cloudflare's, so many people would share one limit. Keep the DNS record "DNS only" until that is handled.
