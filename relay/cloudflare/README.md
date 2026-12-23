# Relay logins for the web demo

Two browsers on restrictive networks can only connect through a relay. This Worker gives the demo page short-lived logins for [Cloudflare's hosted TURN relay](https://developers.cloudflare.com/realtime/turn/), so the secret TURN key never reaches the page. Direct connections are still tried first and used when possible.

## Setup

1. In the Cloudflare dashboard, open **Realtime → TURN Server** and create a TURN key. Note its ID and its secret; the secret is shown only once.
2. In `wrangler.toml`, set `ALLOWED_ORIGINS` to the address of your site, without a path (for example `https://nykwil.github.io`).
3. In this folder, sign in, deploy, and store the ID and secret. Wrangler asks for each value, so neither ends up in a file. It needs Wrangler 4.36 or newer; the latest Wrangler needs a current Node.js LTS release.

   ```
   npx wrangler@latest login
   npx wrangler@latest deploy
   npx wrangler@latest secret put TURN_KEY_ID
   npx wrangler@latest secret put TURN_KEY_SECRET
   ```

4. Put the `https://….workers.dev` address that `deploy` printed into the site's `relay-config.js`. No Unity rebuild is needed.
5. Open the demo with `?relay=1` to force the relay, and check that the game reports **Relayed**.

## Cost and misuse

Check Cloudflare's current [TURN pricing](https://developers.cloudflare.com/realtime/turn/faq/); in December 2026 the first 1,000 GB per month were free and more cost $0.05 per GB. The allowed-site check stops other web pages from using the relay, but a program can fake it. The rate limit is approximate and logins expire after `LOGIN_SECONDS`, which limits misuse but is not a spending cap. Set a billing alert, and delete the TURN key to stop all use at once.
