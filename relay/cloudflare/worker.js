// Gives the web demo short-lived logins for Cloudflare's TURN relay. The TURN key stays here: a web page cannot keep a secret.
// Settings: ALLOWED_ORIGINS and LOGIN_SECONDS in wrangler.toml; TURN_KEY_ID and TURN_KEY_SECRET as Worker secrets.
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") ?? "";
    // Keeps other sites from using the relay through their visitors' browsers. Other programs can fake this header,
    // so the rate limit and the short login lifetime are what bound misuse.
    if (!env.ALLOWED_ORIGINS.split(",").map(allowed => allowed.trim()).includes(origin)) return new Response("Forbidden", { status: 403 });
    const headers = { "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Cache-Control": "no-store" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "POST" } });
    if (request.method !== "POST") return new Response("Use POST", { status: 405, headers });

    const visitor = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: visitor })).success)
      return new Response("Too many requests", { status: 429, headers });

    const reply = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.TURN_KEY_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: Number(env.LOGIN_SECONDS) })
    });
    if (!reply.ok) {
      console.error("Cloudflare refused to create a relay login:", reply.status, await reply.text());
      return new Response("Relay unavailable", { status: 502, headers });
    }
    const { iceServers } = await reply.json();
    // Browsers block port 53, and waiting for it to time out would slow down connecting.
    const usable = iceServers
      .map(server => ({ ...server, urls: [server.urls].flat().filter(url => !/:53(\?|$)/.test(url)) }))
      .filter(server => server.urls.length > 0);
    return Response.json({ iceServers: usable }, { headers });
  }
};
