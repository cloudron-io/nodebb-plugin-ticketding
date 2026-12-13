#!/bin/bash
# Local forum with this plugin linked and the e2e data seeded, in watch mode.
# usage: scripts/dev.sh [--reset]
set -euo pipefail

PLUGIN_DIR=$(realpath "$(dirname "$0")/..")
DEV_DIR=${DEV_DIR:-${PLUGIN_DIR}/.dev}
NODEBB_DIR=${DEV_DIR}/nodebb
NODEBB_VERSION=${NODEBB_VERSION:-$(yq '.env.NODEBB_VERSION' "${PLUGIN_DIR}/.github/workflows/test.yml")}
export NODEBB_PORT=${NODEBB_PORT:-4567}
export ADMIN_PW=${ADMIN_PW:-ticketding-dev-1}
export E2E_STATE=${DEV_DIR}/state
RESET=${1:-}

if [[ -z "${REDIS_HOST:-}" ]]; then
	export REDIS_HOST=127.0.0.1 REDIS_PORT=${REDIS_PORT:-16379}
	export REDIS_CLI="docker exec ticketding-dev-redis redis-cli"
	docker rm -f ticketding-dev-redis >/dev/null 2>&1 || true
	docker run -d --rm --name ticketding-dev-redis -p "127.0.0.1:${REDIS_PORT}:6379" -v ticketding-dev-redis:/data redis:7.4.12-alpine >/dev/null
	OWN_REDIS=1
fi

# On Ctrl+C grunt exits before its NodeBB worker, which hangs in shutdown if Redis is gone first.
cleanup() {
	local pgid
	pgid=$(ps -o pgid= -p $$ | tr -d ' ')
	for _ in $(seq 1 30); do
		pgrep -g "${pgid}" -f "node.* app.js" >/dev/null || break
		sleep 0.5
	done
	pkill -9 -g "${pgid}" -f "node.* app.js" || true
	[[ -z "${OWN_REDIS:-}" ]] || docker stop ticketding-dev-redis >/dev/null
}
trap cleanup EXIT
export REDIS_CLI=${REDIS_CLI:-"redis-cli -h ${REDIS_HOST} -p ${REDIS_PORT:-6379}"}

for _ in $(seq 1 30); do
	[[ "$(${REDIS_CLI} PING 2>/dev/null)" == "PONG" ]] && break
	sleep 1
done
[[ "$(${REDIS_CLI} PING 2>/dev/null)" == "PONG" ]] || { echo "Redis at ${REDIS_HOST}:${REDIS_PORT:-6379} did not answer"; exit 1; }

if [[ "$(git -C "${NODEBB_DIR}" describe --tags 2>/dev/null)" != "${NODEBB_VERSION}" ]]; then
	echo "Installing NodeBB ${NODEBB_VERSION} in ${NODEBB_DIR}"
	rm -rf "${NODEBB_DIR}"
	mkdir -p "${DEV_DIR}"
	git clone -q --depth 1 --branch "${NODEBB_VERSION}" https://github.com/NodeBB/NodeBB.git "${NODEBB_DIR}"
	cp "${NODEBB_DIR}/install/package.json" "${NODEBB_DIR}/package.json"
	(cd "${NODEBB_DIR}" && npm install --no-audit --no-fund)
	RESET=--reset
fi

if [[ "${RESET}" == "--reset" || ! -f "${NODEBB_DIR}/config.json" ]]; then
	echo "Seeding forum (wipes Redis database 0)"
	rm -rf "${E2E_STATE}" && mkdir -p "${E2E_STATE}"
	"${PLUGIN_DIR}/test/e2e/run.sh" "${NODEBB_DIR}"
fi

cat <<INFO

  Forum:  http://localhost:${NODEBB_PORT}  (dashboard: /tickets)
  admin / ${ADMIN_PW}
  alex  / ticketding-test-1   staff (global moderator)
  mara  / ticketding-test-1   ticket author
  tobi  / ticketding-test-1   other user
  Edits to the plugin rebuild and restart NodeBB.

INFO
cd "${NODEBB_DIR}"
npx grunt
