#!/bin/sh
set -eu

# The one-shot Compose service prepares the bind mount for the app's fixed UID.
# Prepare the data and wiki directories, and any existing SQLite database files.
mkdir -p /data/wiki-knowledge
chown 10001:10001 /data /data/wiki-knowledge
for file in /data/sqlite.db /data/sqlite.db-shm /data/sqlite.db-wal; do
	if [ -e "$file" ]; then
		chown -h 10001:10001 "$file"
	fi
done
