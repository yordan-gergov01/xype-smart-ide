#!/bin/sh
# Renders the Redis config into the tmpfs at /data and starts the server with it,
# so no password ever appears on a command line. Compose invokes this script through
# `sh`. No persistence: a 64 MB cache, least recently used keys evicted.
#
# Users: `default` (password REDIS_PASSWORD) is for the container healthcheck and
# operators; the backend gets its own ACL user: read, write and connection commands
# only (no dangerous or admin ones), keys under `xype:` only, and no pub/sub. Of
# scripting, only EVALSHA and SCRIPT LOAD (the rate limiter's script, ADR-0014).
set -eu

require() {
    eval "value=\${$1:-}"
    if [ -z "$value" ]; then
        echo "error: environment variable $1 must be set" >&2
        exit 1
    fi
    case "$value" in
        *[[:space:]]* | *'"'* | *'\'* | *'>'* | *'<'*)
            echo "error: $1 must not contain spaces, quotes, backslashes, < or >" >&2
            exit 1
            ;;
    esac
}

for name in REDIS_PASSWORD REDIS_BACKEND_USER REDIS_BACKEND_PASSWORD; do
    require "$name"
done
case "$REDIS_BACKEND_USER" in
    default | [~\&+\-]*)
        echo "error: REDIS_BACKEND_USER must not be 'default' or start with ~ & + -" >&2
        exit 1
        ;;
esac

for file in tls.crt tls.key ca.crt; do
    if [ ! -r "/certs/$file" ]; then
        echo "error: /certs/$file is missing; create the dev CA (docs/runbooks/local-dev.md)" >&2
        exit 1
    fi
done

# TLS only (ADR-0036): no plaintext port. Clients authenticate with ACL passwords, not
# certificates.
umask 077
cat > /data/redis.conf <<EOF
port 0
tls-port 6379
tls-cert-file /certs/tls.crt
tls-key-file /certs/tls.key
tls-ca-cert-file /certs/ca.crt
tls-auth-clients no
tls-protocols "TLSv1.2 TLSv1.3"
requirepass $REDIS_PASSWORD
user $REDIS_BACKEND_USER on >$REDIS_BACKEND_PASSWORD resetchannels ~xype:* +@read +@write +@fast +@connection -@dangerous -@admin -@scripting -@pubsub +evalsha +script|load
save ""
appendonly no
maxmemory 64mb
maxmemory-policy allkeys-lru
EOF

exec redis-server /data/redis.conf
