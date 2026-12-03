#!/bin/sh
# Separate databases so PHPUnit (RefreshDatabase) and the browser integration suite
# never touch development data.
set -eu

for database in versalo_test versalo_e2e; do
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
        -c "CREATE DATABASE \"$database\" OWNER \"$POSTGRES_USER\""
done
