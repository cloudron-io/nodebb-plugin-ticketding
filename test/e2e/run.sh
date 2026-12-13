#!/bin/bash
# Installs a fresh forum in NODEBB_DIR with this plugin, then runs setup.mjs and flow.mjs against it.
# Needs an empty Redis at REDIS_HOST:REDIS_PORT (database 0 is flushed) and redis-cli (or REDIS_CLI).
set -euo pipefail

NODEBB_DIR=$(realpath "${1:?usage: run.sh <nodebb-dir>}")
PLUGIN_DIR=$(realpath "$(dirname "$0")/../..")
export REDIS_HOST=${REDIS_HOST:-127.0.0.1}
export REDIS_PORT=${REDIS_PORT:-6379}
export REDIS_CLI=${REDIS_CLI:-"redis-cli -h ${REDIS_HOST} -p ${REDIS_PORT}"}
export ADMIN_PW=${ADMIN_PW:-"e2e-$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"}
export E2E_STATE=${E2E_STATE:-$(mktemp -d)}
PORT=${NODEBB_PORT:-4599}
export NODEBB_URL="http://localhost:${PORT}"
LOG="${E2E_STATE}/nodebb.log"

redis() { ${REDIS_CLI} "$@"; }

step() { echo "== $(date +%T) $*"; }

step "nodebb setup"
redis FLUSHALL >/dev/null
cd "${NODEBB_DIR}"
rm -f config.json
./nodebb setup "{\"url\":\"http://localhost:${PORT}\",\"secret\":\"$(node -p 'crypto.randomUUID()')\",\"database\":\"redis\",\"redis:host\":\"${REDIS_HOST}\",\"redis:port\":${REDIS_PORT},\"redis:password\":\"\",\"redis:database\":0,\"port\":${PORT},\"admin:username\":\"admin\",\"admin:email\":\"admin@example.com\",\"admin:password\":\"${ADMIN_PW}\",\"admin:password:confirm\":\"${ADMIN_PW}\"}" > "${E2E_STATE}/setup.log" 2>&1
ln -sfn "${PLUGIN_DIR}" node_modules/nodebb-plugin-ticketding
./nodebb activate nodebb-plugin-ticketding >/dev/null

# Settings go in before the first start; NodeBB caches them in memory. A fresh forum has 4
# categories, so the first one setup.mjs creates (Support) gets cid 5.
redis HSET config postDelay 0 newbiePostDelay 0 initialPostDelay 0 newbieReputationThreshold 0 postQueue 0 >/dev/null
redis HSET settings:ticketding cid_5 on staleReplyUid 1 staleReplyText "We have not heard back from you. This ticket closes in 14 days unless you reply." >/dev/null

step "nodebb build"
./nodebb build > "${E2E_STATE}/build.log" 2>&1
start_server() {
	node app.js >> "${LOG}" 2>&1 &
	SERVER=$!
	for _ in $(seq 1 120); do
		[[ $(grep -c "NodeBB Ready" "${LOG}") -ge $1 ]] && return
		kill -0 ${SERVER} 2>/dev/null || { cat "${LOG}"; exit 1; }
		sleep 1
	done
	echo "NodeBB did not start"; exit 1
}
stop_server() {
	kill ${SERVER}
	for _ in $(seq 1 30); do
		kill -0 ${SERVER} 2>/dev/null || return 0
		sleep 1
	done
	echo "NodeBB did not stop, killing it"
	kill -9 ${SERVER}
}
[[ -n "${KEEP_SERVER:-}" ]] || trap 'kill ${SERVER} 2>/dev/null || true' EXIT

step "start"
start_server 1
step "setup.mjs"
(cd "${PLUGIN_DIR}/test/e2e" && node setup.mjs)
# setup.mjs writes topic hashes straight to Redis; a restart drops NodeBB's in-memory object cache
step "restart"
stop_server
start_server 2
step "flow.mjs"
cd "${PLUGIN_DIR}/test/e2e"
node flow.mjs || { grep -iE "error|ticketding" "${LOG}" | tail -40; exit 1; }
