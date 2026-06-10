# =============================================================================
# HASAD database image — multi-stage build
# =============================================================================
#
# Stage 1 (sql-builder)
#   Uses Python + the bcrypt library to replace the password placeholders in
#   init.sql with real bcrypt hashes (rounds=12), then writes the finished SQL
#   to /tmp/init_final.sql.
#
# Stage 2 (final)
#   Starts from the official postgres:16-alpine image, upgrades all OS packages
#   to patch known CVEs, and places the generated SQL in the standard PostgreSQL
#   init directory (/docker-entrypoint-initdb.d/).
#
# PostgreSQL executes every *.sql file in that directory exactly once — on the
# very first startup when the data volume is empty.  Subsequent restarts skip
# the init scripts entirely, so the demo data is never duplicated.
# =============================================================================

# ── Stage 1: generate bcrypt hashes and produce the final init.sql ────────────
FROM python:3.10-slim AS sql-builder

# Pin bcrypt to the same major version used by the backend
RUN pip install --no-cache-dir "bcrypt==4.3.0"

COPY init.sql /tmp/init.sql

# Replace placeholder strings with real bcrypt hashes.
# Using -c keeps the build layer cache-friendly and avoids shell escaping issues.
RUN python3 -c "\
import bcrypt; \
farmer = bcrypt.hashpw(b'Demo1234!',  bcrypt.gensalt(12)).decode(); \
admin  = bcrypt.hashpw(b'Admin1234!', bcrypt.gensalt(12)).decode(); \
sql    = open('/tmp/init.sql').read(); \
sql    = sql.replace('__FARMER_PASSWORD_HASH__', farmer); \
sql    = sql.replace('__ADMIN_PASSWORD_HASH__',  admin); \
open('/tmp/init_final.sql', 'w').write(sql); \
print('[hasher] bcrypt hashes generated — init_final.sql written.'); \
"

# ── Stage 2: final postgres image ─────────────────────────────────────────────
FROM postgres:16-alpine

# Upgrade all Alpine OS packages to patch any known CVEs before the Trivy scan.
RUN apk upgrade --no-cache

# Copy the fully-resolved SQL into the PostgreSQL init directory.
# The filename prefix "01_" ensures it runs before any other scripts if more
# are ever added.
COPY --from=sql-builder /tmp/init_final.sql /docker-entrypoint-initdb.d/01_init.sql
