# OutbidSocial MVP

Social-profile bidding leaderboard inspired by the public attention-market pattern on outbid.lol, adapted for Instagram, TikTok, X/Twitter, Facebook, YouTube, Threads, and Reddit accounts. The MVP prioritizes group-based exposure, strict bid accounting, anonymous ownership, and payment-ready architecture.

## What is implemented

- React + Vite frontend with an Apple-like neutral visual style.
- Core flow: profile input, profile preview, bid amount, Creem checkout, group assignment, ranking refresh, group switching, and "My listings".
- Cloudflare Workers API scaffold using Hono.
- Cloudflare D1 schema for owners, sessions, bid groups, profiles, orders, payment events, recovery tokens, and analytics.
- Payment-provider boundary for PayPal and Creem checkout adapters.
- Webhook handlers structured around signed verification, idempotent payment events, pending orders, and integer-cent updates.

## Local development

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173/.

For local payment testing, run the Worker as well:

```bash
npm run worker:dev
```

Vite proxies `/api/*` to `http://127.0.0.1:8787`, so the frontend can create real Creem checkout sessions locally when Wrangler has D1 and Creem test credentials configured.

Build check:

```bash
npm run build
```

## Cloudflare setup

1. Create a D1 database and replace `database_id` in `wrangler.toml`.
2. Apply `migrations/0001_initial.sql`.
3. Create the R2 bucket named in `wrangler.toml` if avatar uploads are enabled.
4. Set production secrets:

```bash
wrangler secret put PAYPAL_CLIENT_ID
wrangler secret put PAYPAL_CLIENT_SECRET
wrangler secret put PAYPAL_WEBHOOK_ID
wrangler secret put CREEM_API_KEY
wrangler secret put CREEM_WEBHOOK_SECRET
```

Set these non-secret vars in `wrangler.toml`:

```toml
CREEM_API_BASE = "https://test-api.creem.io"
CREEM_PRODUCT_ID = "prod_VIAZqvcMTdVUBm4hUvX13"
```

Use `https://api.creem.io` and the production product id when going live.

Configure the Creem webhook endpoint as:

```text
https://your-domain.com/api/webhooks/creem
```

## Payment notes

Creem is the primary payment provider. The Worker flow is:

1. `POST /api/orders` creates a local `pending` order.
2. Worker creates a Creem checkout with `product_id`, `units: 1`, `custom_price` in cents, `request_id = order_id`, and bid metadata.
3. Provider redirects the browser, but redirects do not change rank.
4. Signed webhook verifies the event.
5. `payment_events` enforces idempotency.
6. Paid orders increment `total_bid_cents` using integer cents and then update group/rank data.

PayPal webhook verification is intentionally fail-closed until the live PayPal verification call is wired with the production credentials. Creem HMAC verification is wired against `CREEM_WEBHOOK_SECRET`.

## MVP next steps

- Replace fake social-profile preview with platform-specific safe metadata fetchers.
- Add Turnstile and rate limiting to preview, orders, recovery, clicks, and uploads.
- Wire real PayPal checkout creation and PayPal webhook verification API as a fallback provider.
- Implement R2 avatar upload with MIME, size, and domain checks.
- Add email recovery links with hashed, single-use tokens.
