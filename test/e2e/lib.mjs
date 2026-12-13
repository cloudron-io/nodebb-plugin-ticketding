import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const BASE = process.env.NODEBB_URL || 'http://localhost:4599';
export const ADMIN_PW = process.env.ADMIN_PW;
export const USER_PW = 'ticketding-test-1';
export const STATE_FILE = path.join(process.env.E2E_STATE, 'ids.json');

const [redisCmd, ...redisArgs] = (process.env.REDIS_CLI || 'redis-cli').split(' ');
export function redis(...args) {
	return execFileSync(redisCmd, [...redisArgs, ...args.map(String)]).toString().trim();
}

export async function login(username, password) {
	const jar = new Map();
	const req = async (method, path, body) => {
		const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
		if (body !== undefined) {
			headers['content-type'] = 'application/json';
		}
		if (method !== 'GET' && s.csrf) {
			headers['x-csrf-token'] = s.csrf;
		}
		const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(30000) });
		for (const c of res.headers.getSetCookie()) {
			const [pair] = c.split(';');
			const i = pair.indexOf('=');
			jar.set(pair.slice(0, i), pair.slice(i + 1));
		}
		const text = await res.text();
		let json;
		try { json = JSON.parse(text); } catch { json = text; }
		return { status: res.status, json };
	};
	const s = { req, csrf: null };
	s.csrf = (await req('GET', '/api/config')).json.csrf_token;
	const r = await req('POST', '/login', { username, password });
	if (r.status !== 200) {
		throw new Error(`login ${username} failed: ${r.status} ${JSON.stringify(r.json)}`);
	}
	s.csrf = (await req('GET', '/api/config')).json.csrf_token;
	s.api = async (method, path, body) => {
		const r2 = await req(method, `/api/v3${path}`, body);
		if (r2.status >= 400) {
			throw new Error(`${method} ${path} -> ${r2.status} ${JSON.stringify(r2.json)}`);
		}
		return r2.json.response;
	};
	return s;
}

let failures = 0;
export function check(label, actual, expected) {
	const ok = JSON.stringify(actual) === JSON.stringify(expected);
	if (!ok) failures += 1;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`);
}
export function done() {
	console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
	process.exit(failures ? 1 : 0);
}
