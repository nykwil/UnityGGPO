// Plays the built VectorWar web demo between two separate headless browser processes over WebRTC.
//   node scripts/run-web-validation.mjs [--site build/players/Web] [--frames 900] [--reply-delay 0]
//        [--host-browser path] [--guest-browser path] [--url https://...]   (--url tests a published demo instead of --site)
//        [--relay]        forces the traffic through a local TURN relay, with logins from the real relay/cloudflare/worker.js
//        [--relay-service https://... --relay-origin https://...]   forces the traffic through the real relay behind a deployed
//                         Worker, asking as one of its allowed sites; with --url, the page's own service is used
//        [--relay-down]   the login service fails, and the players must still connect directly
// Requires Node 22+ and a Chromium-based browser. Passes when both peers pass the target frame with at least one real
// rollback, no desyncs (GekkoNet compares confirmed checksums) and no page errors.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import relayWorker from "../relay/cloudflare/worker.js";
import { startTurnServer } from "./turn-test-server.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf("--" + name); return i < 0 ? fallback : args[i + 1]; };
const root = resolve(import.meta.dirname, "..");
const site = resolve(root, option("site", "build/players/Web"));
const frames = Number(option("frames", 900)), replyDelay = Number(option("reply-delay", 0));
const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
const sleep = ms => new Promise(done => setTimeout(done, ms));

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const service = option("relay-service"), relay = args.includes("--relay") || !!service, relayDown = args.includes("--relay-down");
let turn;
// Runs the Worker as Cloudflare would, except that Cloudflare's own answer comes from the local relay.
async function relayLogin(request) {
  if (service) return await fetch(service, { method: "POST", headers: { Origin: option("relay-origin") } });
  const realFetch = globalThis.fetch, origin = `http://${request.headers.host}`;
  globalThis.fetch = async (url, init) => {
    if (relayDown) return new Response("down", { status: 500 });
    if (!String(url).includes("/keys/test-key/") || init.headers.Authorization !== "Bearer test-secret") return new Response("bad key", { status: 401 });
    return Response.json({ iceServers: [{ urls: [turn.url, "turn:192.0.2.1:53?transport=udp"], username: turn.username, credential: turn.credential }] }, { status: 201 });
  };
  try {
    return await relayWorker.fetch(new Request(origin + request.url, { method: request.method, headers: { Origin: request.headers.origin ?? "" } }),
      { ALLOWED_ORIGINS: origin, LOGIN_SECONDS: "7200", TURN_KEY_ID: "test-key", TURN_KEY_SECRET: "test-secret" });
  } finally { globalThis.fetch = realFetch; }
}
const server = createServer(async (request, response) => {
  if (request.url === "/relay-login") {
    const reply = await relayLogin(request);
    response.writeHead(reply.status, { "Content-Type": "application/json" }).end(Buffer.from(await reply.arrayBuffer()));
    return;
  }
  const path = normalize(join(site, new URL(request.url, "http://localhost").pathname.replace(/\/$/, "/index.html")));
  if (!path.startsWith(site) || !existsSync(path)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
});

class Page {
  problems = [];
  static async open(name, executable, url, setup) {
    const page = new Page();
    page.name = name;
    page.profile = mkdtempSync(join(tmpdir(), "gekko-web-"));
    page.process = spawn(executable, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--window-size=1000,1000",
      "--enable-unsafe-swiftshader", "--user-data-dir=" + page.profile, "about:blank"], { stdio: "ignore" });
    const portFile = join(page.profile, "DevToolsActivePort");
    for (let i = 0; !existsSync(portFile); i++) { if (i > 100) throw new Error(name + ": browser did not start"); await sleep(100); }
    await sleep(200);
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === "page");
    page.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => { page.socket.onopen = done; page.socket.onerror = fail; });
    page.pending = new Map(); page.next = 1;
    page.socket.onmessage = message => {
      const data = JSON.parse(message.data);
      if (data.id) { page.pending.get(data.id)(data); page.pending.delete(data.id); }
      else if (data.method === "Runtime.exceptionThrown") page.problems.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
      else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") page.problems.push(data.params.args.map(a => a.value ?? a.description).join(" "));
    };
    await page.send("Runtime.enable"); await page.send("Page.enable");
    if (setup) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: setup });
    await page.send("Page.navigate", { url });
    return page;
  }
  send(method, params = {}) {
    const id = this.next++;
    return new Promise(done => { this.pending.set(id, done); this.socket.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const reply = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.result.exceptionDetails) throw new Error(this.name + ": " + (reply.result.exceptionDetails.exception?.description ?? "script failed"));
    return reply.result.result.value;
  }
  async until(expression, what, seconds = 40) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
      const value = await this.eval(`(() => { try { return ${expression}; } catch { return false; } })()`);
      if (value) return value;
    }
    throw new Error(`${this.name}: timed out waiting for ${what}. State: ${await this.eval("JSON.stringify(state)")} ${this.problems.join("\n")}`);
  }
  key(type, key, code, virtual) { return this.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: virtual }); }
  async screenshot(path) { writeFileSync(path, Buffer.from((await this.send("Page.captureScreenshot")).result.data, "base64")); }
  async close() {
    // Closing through the browser ends its child processes too.
    await Promise.race([this.send("Browser.close"), sleep(2000)]);
    this.process.kill();
    await sleep(300);
    try { rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in the temp folder */ }
  }
}

const pages = [];
try {
  const published = option("url");
  if (!published && !existsSync(join(site, "index.html"))) throw new Error(`No web build at ${site}. Run VectorWarBuild.BuildWeb first.`);
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  if (relay && !service) {
    const address = Object.values(networkInterfaces()).flat().find(i => i.family === "IPv4" && !i.internal)?.address;
    if (!address) throw new Error("The relay test needs a network interface: browsers do not relay through loopback.");
    turn = await startTurnServer(address);
  }
  const setup = !published && (relay || relayDown) ? "window.VECTORWAR_RELAY = '/relay-login'" : undefined;
  const url = (published ?? `http://127.0.0.1:${server.address().port}/`) + (relay ? "?relay=1" : "");
  const host = await Page.open("host", option("host-browser", chrome), url, setup); pages.push(host);
  await host.until("!document.getElementById('panel').hidden", "the game to load");
  const invite = async () => {
    if (!await host.eval("document.getElementById('host').click(); document.getElementById('menu').hidden")) throw new Error("The menu stayed active while creating an invite.");
    return await host.until("state.phase === 'waiting' && document.getElementById('invite-link').value", "an invite link");
  };
  const link = await invite();
  // The guest opens the link exactly as a friend would.
  const guest = await Page.open("guest", option("guest-browser", chrome), link, setup); pages.push(guest);
  const reply = await guest.until("state.phase === 'waiting' && document.getElementById('reply-code').value", "a reply code");
  console.log(`invite link ${link.length} characters, reply code ${reply.length}`);

  const submit = text => host.eval(`document.getElementById('reply').value = ${JSON.stringify(text)}; document.getElementById('reply-form').requestSubmit()`);
  await submit(reply.slice(0, 40));
  await host.until("state.error && state.phase === 'waiting'", "a damaged reply code to be reported and the invite kept");
  await sleep(replyDelay * 1000);
  await submit(reply); await submit(reply); // as a double click would
  await Promise.all(pages.map(page => page.until("state.phase === 'playing'", "the session to start")));

  // Irregular input from both sides makes predictions wrong, so rollbacks happen.
  const keys = [["ArrowUp", "ArrowUp", 38], ["ArrowLeft", "ArrowLeft", 37], [" ", "Space", 32], ["ArrowRight", "ArrowRight", 39]];
  let playing = true;
  const press = async (page, offset) => {
    for (let i = offset; playing; i++) {
      const key = keys[i % keys.length];
      await page.key("keyDown", ...key); await sleep(90 + (i * 37) % 110); await page.key("keyUp", ...key); await sleep(30);
    }
  };
  const input = [press(host, 0), press(guest, 2)];
  await Promise.all(pages.map(page => page.until(`state.frame >= ${frames} || state.phase !== 'playing'`, `frame ${frames}`, 50)));
  // A fast link may need no rollback for a while, so keep playing until one happens.
  for (const end = Date.now() + 30000; Date.now() < end; await sleep(250))
    if ((await Promise.all(pages.map(page => page.eval("state.rollbacks")))).some(count => count > 0)) break;
  playing = false; await Promise.all(input);
  if (!published || relay) await Promise.all(pages.map(page => page.until(`state.route === '${relay ? "Relayed" : "Direct"}'`, "the expected route", 10)));
  const results = await Promise.all(pages.map(page => page.eval("state")));
  await Promise.all(pages.map(page => page.screenshot(join(root, `build/web-${page.name}.png`))));
  results.forEach((result, i) => console.log(`${pages[i].name}: ${result.phase}, ${result.route}, frame ${result.frame}, ping ${result.ping} ms, rollbacks ${result.rollbacks}, desyncs ${result.desyncs} ${result.error}`));
  for (const result of results) if (result.phase !== "playing" || result.frame < frames || result.desyncs || result.error) throw new Error("A peer did not stay in the session.");
  if (turn) {
    console.log(`relay: ${turn.stats.allocations} allocations, ${turn.stats.relayedPackets} packets, ${turn.stats.rejected} rejected logins`);
    if (turn.stats.relayedPackets < frames || turn.stats.rejected) throw new Error("The relay did not carry the session.");
  }
  if (!results.some(result => result.rollbacks > 0)) throw new Error("No rollbacks happened, so the run proves little.");

  await guest.eval("document.querySelector('#game .leave').click()");
  await host.until("state.phase === 'menu' && state.error", "the host to notice that the guest left", 20);
  // A second invite, opened in the guest's tab that already shows the demo.
  const second = await invite();
  if (await host.eval("document.getElementById('reply').value")) throw new Error("The old reply code was kept for a new invite.");
  await guest.eval(`location.href = ${JSON.stringify(second)}`);
  await guest.until("state.phase === 'waiting' && !state.host && document.getElementById('reply-code').value", "a reply code for the second invite");
  await host.eval("document.querySelector('#hosting .leave').click()");
  await host.until("state.phase === 'menu'", "the menu after cancelling");
  await host.eval("document.getElementById('local').click()");
  await host.until("state.phase === 'local' && state.frame > 60", "a local game after the online one");
  const problems = pages.flatMap(page => page.problems.map(problem => page.name + ": " + problem));
  if (problems.length) throw new Error("Page errors:\n" + problems.join("\n"));
  console.log("PASS web demo: invite, damaged code, online session" + (relay ? " through the relay" : relayDown ? " without the relay service" : "") + ", leaving and local play");
} catch (error) {
  console.error("FAIL " + error.message);
  process.exitCode = 1;
} finally {
  await Promise.all(pages.map(page => page.close()));
  turn?.close();
  server.close(); server.closeAllConnections();
}
