// Checks the relay login Worker without a Cloudflare account: node scripts/test-relay-worker.mjs
import assert from "node:assert/strict";
import worker from "../relay/cloudflare/worker.js";

const site = "https://nykwil.github.io";
const env = { ALLOWED_ORIGINS: `https://other.example, ${site}`, LOGIN_SECONDS: "7200", TURN_KEY_ID: "id", TURN_KEY_SECRET: "secret-value" };
const ask = (origin, method = "POST", extra = {}) => worker.fetch(new Request("https://relay.example/", { method, headers: origin ? { Origin: origin } : {} }), { ...env, ...extra });
let calls = [], status = 201;
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return Response.json({ iceServers: [{ urls: ["stun:a:3478", "stun:a:53"] }, { urls: ["turn:a:3478?transport=udp", "turn:a:53?transport=udp", "turns:a:5349?transport=tcp"], username: "u", credential: "c" }, { urls: "stun:b:53" }] }, { status });
};
console.error = () => { };

assert.equal((await ask("https://evil.example")).status, 403);
assert.equal((await ask(site + ".evil.example")).status, 403);
assert.equal((await ask(null)).status, 403);
assert.equal((await ask(site, "GET")).status, 405);
const preflight = await ask(site, "OPTIONS");
assert.equal(preflight.status, 204); assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), site);
assert.equal((await ask(site, "POST", { LOGIN_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
assert.equal(calls.length, 0, "refused requests must not create logins");

const reply = await ask(site, "POST", { LOGIN_LIMIT: { limit: async () => ({ success: true }) } }), text = await reply.text();
assert.equal(reply.status, 200); assert.equal(reply.headers.get("Access-Control-Allow-Origin"), site); assert.equal(reply.headers.get("Cache-Control"), "no-store");
assert.deepEqual(JSON.parse(text).iceServers, [{ urls: ["stun:a:3478"] }, { urls: ["turn:a:3478?transport=udp", "turns:a:5349?transport=tcp"], username: "u", credential: "c" }]);
assert.deepEqual(JSON.parse(calls[0].init.body), { ttl: 7200 });
assert.equal(calls[0].init.headers.Authorization, "Bearer secret-value");

status = 401;
const refused = await ask(site);
assert.equal(refused.status, 502);
assert.ok(!(text + await refused.text()).includes("secret-value"), "the TURN key must never reach the page");
console.log("PASS relay login Worker");
