# OutbidProduct

OutbidProduct is a weekly internet product directory for companies, teams, creators, and individuals with a public website, product page, app store page, service, or online business.

Payments cover product listing and placement only. We do not guarantee clicks, traffic, downloads, sales, or conversions.

## What Is Implemented

- React + Vite frontend for weekly product discovery and submission.
- Week-based directory model: each week starts Wednesday at 00:00 UTC and ends the next Wednesday at 00:00 UTC, with ended weeks retained as historical archives.
- URL-only product submission. The Worker fetches website title, description, and favicon; App Store and Google Play URLs use the app icon, app name, and subtitle/description when available.
- Fixed placement plans: Standard Listing and Featured Listing.
- Ranking order: placement type, paid amount, then most recent successful payment time.
- Same-URL upgrades charge only the difference between the current weekly amount and the new target amount.
- Cloudflare Worker API using Hono.
- Independent D1 schema for `weeks`, `products`, `listings`, `payments`, `webhook_events`, sessions, owners, and analytics.
- Creem checkout creation with listing/payment/week metadata.
- Signed Creem webhook path with idempotent `webhook_events` processing.
- Cron handler to open the current week, archive ended weeks, expire listings, and recalculate current ranks.
- Public Rules, About, Terms of Service, Privacy Policy, and Refund Policy pages. Legacy Pricing and FAQ URLs remain available with rule-oriented content.

## Local Development

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`.

For local Worker/API testing:

```bash
npm run worker:dev
```

Build check:

```bash
npm run build
```

## Cloudflare Setup

Create completely separate production resources for OutbidProduct. Do not reuse the previous project's production databases, Worker names, payment products, webhook URLs, or storage.

Recommended launch setup uses only one Worker plus one D1 database:

```bash
npx wrangler login
npx wrangler d1 create outbidproduct
```

Copy the returned `database_id` into `wrangler.toml`, then apply the schema:

```bash
npx wrangler d1 migrations apply outbidproduct --remote
npm run build
npx wrangler deploy
```

1. Create a new Worker project named `outbidproduct`.
2. Create a new D1 database named `outbidproduct`.
3. Replace `database_id` in `wrangler.toml`.
4. Apply `migrations/0001_initial.sql`.
5. Deploy the Worker with static assets from `dist`.
6. Configure the custom domain `outbidproduct.lol`.
7. Keep the Cron triggers in `wrangler.toml` enabled.

Low-resource strategy for the free plan:

- Use one Worker and one D1 database for the launch version.
- Do not create R2 until product logos or screenshots need to be uploaded by users. Current URL submission stores remote favicon/app icon URLs.
- Do not create KV until there is a measured need for edge caching beyond normal HTTP caching.
- Keep sessions in D1 for now to avoid a separate storage product.
- Keep Cron limited to weekly open/close plus the daily safety pass already configured.

Required secrets:

```bash
wrangler secret put CREEM_API_KEY
wrangler secret put CREEM_WEBHOOK_SECRET
wrangler secret put SESSION_SECRET
wrangler secret put TURNSTILE_SITE_KEY
wrangler secret put TURNSTILE_SECRET_KEY
wrangler secret put EMAIL_API_KEY
wrangler secret put GOOGLE_CLIENT_ID
wrangler secret put GOOGLE_CLIENT_SECRET
wrangler secret put GOOGLE_REDIRECT_URI
```

Required non-secret vars in `wrangler.toml`:

```toml
APP_NAME = "OutbidProduct"
APP_URL = "https://outbidproduct.lol"
PUBLIC_SITE_URL = "https://outbidproduct.lol"
CREEM_API_BASE = "https://api.creem.io"
CREEM_PRODUCT_ID_LISTING = "..."
CREEM_SUCCESS_URL = "https://outbidproduct.lol/payment/success"
CREEM_CANCEL_URL = "https://outbidproduct.lol/payment/cancel"
EMAIL_FROM = "OutbidProduct <support@outbidproduct.lol>"
SUPPORT_EMAIL = "support@outbidproduct.lol"
```

Creem webhook endpoint:

```text
https://outbidproduct.lol/api/webhooks/creem
```

Creem Test Mode product copy:

```text
docs/creem-test-products.md
```

## Payment Flow

1. User submits a product or app URL and a weekly placement amount.
2. Worker fetches metadata, then creates or reuses the product record.
3. Worker creates a pending listing for the selected week and placement type.
4. Worker creates a pending payment and Creem Checkout.
5. Creem sends a signed `checkout.completed` webhook.
6. Worker validates the signature.
7. Worker inserts the provider event into `webhook_events` with a unique constraint.
8. Worker activates the listing, sets the expiry to the current week end, recalculates ranks, and marks the payment paid.
9. The payment success page only polls status. It is not a source of truth for listing rights.

## Acceptance Checklist

- No production resource is shared with the previous project.
- Rules and checkout clearly show price, weekly period, placement rights, and week end.
- Standard and Featured plans deliver explicit listing rights.
- Current week is labeled `Week01`; historical weeks remain accessible.
- Duplicate Creem webhook events do not create duplicate rights.
- The same product cannot create the same placement type twice in the same week.
- Public pages exist for Rules, About, Terms, Privacy, and Refund Policy.
- Site copy avoids promises of clicks, traffic, downloads, sales, or conversions.
