#!/bin/bash
# Installs a fresh forum in NODEBB_DIR with this plugin, then runs setup.mjs and flow.mjs against it.
# Wipes the database it gets: Redis database 0, or with NODEBB_DB=mongo the MongoDB database "nodebb".
# NODEBB_INSTANCES=2 runs NodeBB as a cluster through loader.js, as the Cloudron package does.
set -euo pipefail

NODEBB_DIR=$(realpath "${1:?usage: run.sh <nodebb-dir>}")
PLUGIN_DIR=$(realpath "$(dirname "$0")/../..")
export NODEBB_DIR
export REDIS_HOST=${REDIS_HOST:-127.0.0.1}
export REDIS_PORT=${REDIS_PORT:-6379}
export MONGO_HOST=${MONGO_HOST:-127.0.0.1}
export MONGO_PORT=${MONGO_PORT:-27017}
export NODEBB_DB=${NODEBB_DB:-redis}
INSTANCES=${NODEBB_INSTANCES:-1}
export ADMIN_PW=${ADMIN_PW:-"e2e-$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"}
export E2E_STATE=${E2E_STATE:-$(mktemp -d)}
export E2E_PORT=${NODEBB_PORT:-4599}
E2E_PORTS=$(seq -s, "${E2E_PORT}" $((E2E_PORT + INSTANCES - 1)))
export E2E_PORTS
NODEBB_URLS=$(for p in ${E2E_PORTS//,/ }; do printf 'http://localhost:%s,' "${p}"; done)
export NODEBB_URLS=${NODEBB_URLS%,}
LOG="${E2E_STATE}/nodebb.log"
DB_HELPER="${PLUGIN_DIR}/test/e2e/db.cjs"

step() { echo "== $(date +%T) $*"; }

cd "${NODEBB_DIR}"
step "wipe ${NODEBB_DB} database"
yq -n -o json '.url = "http://localhost:" + strenv(E2E_PORT) | .port = env(E2E_PORT) | .database = strenv(NODEBB_DB)
	| .redis = {"host": strenv(REDIS_HOST), "port": env(REDIS_PORT), "password": "", "database": 0}
	| .mongo = {"host": strenv(MONGO_HOST), "port": env(MONGO_PORT), "database": "nodebb"}' > config.json
node "${DB_HELPER}" '[["emptydb"]]' >/dev/null
rm config.json

step "nodebb setup"
SECRET=$(node -p 'crypto.randomUUID()')
export SECRET
yq -n -o json -I0 '.url = "http://localhost:" + strenv(E2E_PORT) | .secret = strenv(SECRET) | .port = env(E2E_PORT) | .database = strenv(NODEBB_DB)
	| .["redis:host"] = strenv(REDIS_HOST) | .["redis:port"] = env(REDIS_PORT) | .["redis:password"] = "" | .["redis:database"] = 0
	| .["mongo:host"] = strenv(MONGO_HOST) | .["mongo:port"] = env(MONGO_PORT) | .["mongo:database"] = "nodebb" | .["mongo:username"] = "" | .["mongo:password"] = ""
	| .["admin:username"] = "admin" | .["admin:email"] = "admin@example.com" | .["admin:password"] = strenv(ADMIN_PW) | .["admin:password:confirm"] = strenv(ADMIN_PW)' > "${E2E_STATE}/setup.json"
./nodebb setup "$(cat "${E2E_STATE}/setup.json")" > "${E2E_STATE}/setup.log" 2>&1
# Same layout as the Cloudron package: Redis next to MongoDB for pubsub, one port per instance
yq -i -o json '.redis = {"host": strenv(REDIS_HOST), "port": env(REDIS_PORT), "password": "", "database": 0}' config.json
(( INSTANCES == 1 )) || PORTS_JSON="[${E2E_PORTS}]" yq -i -o json '.port = env(PORTS_JSON)' config.json
ln -sfn "${PLUGIN_DIR}" node_modules/nodebb-plugin-ticketding
./nodebb activate nodebb-plugin-ticketding >/dev/null

# Settings go in before the first start; NodeBB caches them in memory. A fresh forum has 4
# categories, so the first one setup.mjs creates (Support) gets cid 5.
node "${DB_HELPER}" '[
	["setObject", "config", {"postDelay": 0, "newbiePostDelay": 0, "initialPostDelay": 0, "newbieReputationThreshold": 0, "postQueue": 0}],
	["setObject", "settings:ticketding", {"cid_5": "on", "staleReplyUid": 1, "staleReplyText": "We have not heard back from you. This ticket closes in 14 days unless you reply."}]
]' >/dev/null

step "nodebb build"
./nodebb build > "${E2E_STATE}/build.log" 2>&1
start_server() {
	if (( INSTANCES > 1 )); then
		node loader.js --no-daemon --no-silent >> "${LOG}" 2>&1 &
	else
		node app.js >> "${LOG}" 2>&1 &
	fi
	SERVER=$!
	for _ in $(seq 1 120); do
		[[ $(grep -c "NodeBB Ready" "${LOG}") -ge $(($1 * INSTANCES)) ]] && return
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

step "start ${INSTANCES} instance(s) on ${E2E_PORTS}"
start_server 1
step "setup.mjs"
(cd "${PLUGIN_DIR}/test/e2e" && node setup.mjs)
# A single instance gets no cache invalidation for the hashes setup.mjs wrote; a restart drops its cache
step "restart"
stop_server
start_server 2
step "flow.mjs"
cd "${PLUGIN_DIR}/test/e2e"
node flow.mjs || { grep -iE "error|ticketding" "${LOG}" | tail -40; exit 1; }
