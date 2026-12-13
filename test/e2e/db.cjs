'use strict';

// Runs NodeBB database calls for the e2e scripts, on whatever backend config.json names.
// usage (cwd = NodeBB directory): node db.cjs '[["setObject", "key", {...}], ["cacheDel", "settings:x"], ...]'
// In a cluster the cache deletes go out over Redis pubsub, so running instances drop stale copies.
const path = require('node:path');

const base = process.cwd();
const nconf = require(path.join(base, 'node_modules/nconf'));

nconf.file({ file: path.join(base, 'config.json') });
nconf.defaults({ base_dir: base, isCluster: false });
const ports = nconf.get('port');
nconf.set('isCluster', Array.isArray(ports) && ports.length > 1);

// winston logs to stdout by default, which would break the JSON result
const winston = require(path.join(base, 'node_modules/winston'));
winston.add(new winston.transports.Console({ level: 'warn', stderrLevels: ['error', 'warn'] }));

const db = require(path.join(base, 'src/database'));
const cache = require(path.join(base, 'src/cache'));

(async () => {
	await db.init();
	const out = [];
	for (const [method, ...args] of JSON.parse(process.argv[2])) {
		if (method === 'cacheDel') {
			cache.del(args[0]);
			out.push(null);
		} else {
			out.push(await db[method](...args));
		}
	}
	console.log(JSON.stringify(out));
	// pubsub.publish does not return a promise
	await new Promise(r => setTimeout(r, 300));
	process.exit(0);
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
