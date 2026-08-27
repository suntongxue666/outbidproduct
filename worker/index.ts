import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { CreemAdapter } from "./payments";

type Bindings = {
  DB: D1Database;
  APP_NAME?: string;
  APP_URL: string;
  PUBLIC_SITE_URL?: string;
  CREEM_API_KEY?: string;
  CREEM_API_BASE?: string;
  CREEM_WEBHOOK_SECRET?: string;
  CREEM_PRODUCT_ID_LISTING?: string;
  CREEM_SUCCESS_URL?: string;
  CREEM_CANCEL_URL?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  SUPPORT_EMAIL?: string;
  FREE_LISTINGS_ENABLED?: string;
  SESSION_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
};

type Variables = {
  ownerId: string;
};

type WeekStatus = "open" | "closed" | "archived";
type PlacementType = "standard" | "featured";
type ProductType = "Website" | "Web App" | "Mobile App" | "AI Tool" | "SaaS" | "Developer Tool";

type ListingRequest = {
  productName?: string;
  productUrl?: string;
  url?: string;
  shortDescription?: string;
  fullDescription?: string;
  logoUrl?: string;
  screenshots?: string;
  productType?: ProductType;
  category?: string;
  platforms?: string;
  pricingModel?: string;
  makerName: string;
  makerXHandle?: string;
  contactEmail: string;
  launchDate?: string;
  placementType?: PlacementType;
  amountCents: number;
  currency?: string;
  weekSlug?: string;
  paymentProvider?: "creem";
};

type CreemWebhookEvent = {
  id?: string;
  type?: string;
  eventType?: string;
  object?: {
    id?: string;
    request_id?: string;
    customer?: { id?: string; email?: string } | string;
    order?: {
      id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      customer?: { id?: string; email?: string } | string;
    };
    metadata?: Record<string, unknown>;
  };
  data?: {
    order_id?: string;
    request_id?: string;
    customer_id?: string;
    customer_email?: string;
    payment_id?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, unknown>;
  };
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const standardListingCents = 1900;
const featuredListingCents = 7900;
const minListingCents = 100;
const maxListingCents = 99_999_900;

app.use("*", async (c, next) => {
  if (c.req.path.startsWith("/api/webhooks/")) {
    await next();
    return;
  }
  const owner = await ensureOwner(c.env.DB, getCookie(c, "obp_session"));
  c.set("ownerId", owner.ownerId);
  if (owner.sessionToken) {
    setCookie(c, "obp_session", owner.sessionToken, {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 180
    });
  }
  await next();
});

app.get("/api/session", (c) => c.json({ ownerId: c.get("ownerId") }));

app.post("/api/products/preview", async (c) => {
  const body = await c.req.json<{ url: string }>();
  const parsed = parsePublicUrl(body.url);
  if (!parsed) return c.json({ error: "Invalid product URL" }, 400);
  const metadata = await fetchProductMetadata(parsed);
  return c.json({
    productUrl: parsed.toString(),
    title: metadata.title ?? readableNameFromUrl(parsed),
    description: metadata.description ?? "",
    logoUrl: metadata.logoUrl ?? faviconUrl(parsed),
    screenshotUrl: metadata.imageUrl ?? null,
    productType: inferProductType(parsed),
    category: inferProductType(parsed) === "Mobile App" ? "Mobile Apps" : "Website",
    platforms: inferProductType(parsed) === "Mobile App" ? inferAppPlatforms(parsed) : ["Web"]
  });
});

app.get("/api/weeks", async (c) => {
  await ensureCurrentWeek(c.env.DB);
  await refreshWeekStatuses(c.env.DB);
  const weeks = await c.env.DB.prepare(
    "SELECT id, slug, title, starts_at, ends_at, status, created_at FROM weeks ORDER BY starts_at DESC LIMIT 24"
  ).all();
  return c.json({ weeks: weeks.results });
});

app.get("/api/weeks/:slug", async (c) => {
  await ensureCurrentWeek(c.env.DB);
  await refreshWeekStatuses(c.env.DB);
  const week = await c.env.DB.prepare("SELECT id, slug, title, starts_at, ends_at, status FROM weeks WHERE slug = ?")
    .bind(c.req.param("slug"))
    .first<{ id: string; slug: string }>();
  if (!week) return c.json({ error: "Week not found" }, 404);

  const listings = await c.env.DB.prepare(
    `SELECT
       l.id, l.owner_id, w.slug AS week_slug, p.name AS product_name, p.slug AS product_slug, p.url AS product_url,
       p.short_description, p.full_description, p.logo_url, p.screenshots_json, p.product_type, p.category,
       p.platforms_json, p.pricing_model, p.maker_name, p.maker_x_handle, p.contact_email, p.launch_date,
       l.placement_type, l.paid_amount, l.currency, l.rank, l.starts_at, l.expires_at, pay.paid_at,
       l.created_at, COALESCE(l.clicks_count, 0) AS clicks
     FROM listings l
     JOIN products p ON p.id = l.product_id
     JOIN weeks w ON w.id = l.week_id
     LEFT JOIN (
       SELECT listing_id, MAX(paid_at) AS paid_at
       FROM payments
       WHERE status = 'paid'
       GROUP BY listing_id
     ) pay ON pay.listing_id = l.id
     WHERE l.week_id = ? AND l.status = 'active'
     ORDER BY l.rank ASC, l.placement_type DESC, l.paid_amount DESC, pay.paid_at DESC, l.created_at DESC`
  )
    .bind(week.id)
    .all();
  return c.json({ week, listings: listings.results });
});

app.post("/api/listings", async (c) => {
  const body = await c.req.json<ListingRequest>();
  const validation = validateListingRequest(body);
  if (!validation.ok) return c.json({ error: validation.error }, 400);

  const week = body.weekSlug
    ? await c.env.DB.prepare("SELECT * FROM weeks WHERE slug = ? AND status = 'open'").bind(body.weekSlug).first<Record<string, string>>()
    : await ensureCurrentWeek(c.env.DB);
  if (!week) return c.json({ error: "Current week is not open" }, 400);

  const productUrl = canonicalProductUrl(validation.productUrl);
  const normalizedUrl = normalizeUrl(productUrl);
  const amountCents = Math.trunc(body.amountCents);
  if (!Number.isInteger(amountCents) || amountCents < minListingCents) return c.json({ error: "Amount is below the minimum weekly listing fee" }, 400);
  if (amountCents > maxListingCents) return c.json({ error: "Amount is above the maximum weekly listing fee" }, 400);
  if (amountCents % 100 !== 0) return c.json({ error: "Amount must be a whole US dollar" }, 400);

  const ownerId = c.get("ownerId");
  const productId = crypto.randomUUID();
  const listingId = crypto.randomUUID();
  const paymentId = crypto.randomUUID();
  const screenshots = splitCsv(body.screenshots ?? "");
  const metadata = await fetchProductMetadata(productUrl);
  const productName = cleanText(body.productName || metadata.title || readableNameFromUrl(productUrl), 120);
  const shortDescription = cleanText(body.shortDescription || metadata.description || "", 180);
  const fullDescription = cleanText(body.fullDescription || metadata.description || shortDescription, 2000);
  const productType = body.productType || inferProductType(productUrl);
  const category = body.category || (productType === "Mobile App" ? "Mobile Apps" : "Website");
  const platforms = splitCsv(body.platforms ?? "").length ? splitCsv(body.platforms ?? "") : productType === "Mobile App" ? inferAppPlatforms(productUrl) : ["Web"];
  const makerName = cleanText(body.makerName || "Submitted via URL", 120);
  const contactEmail = isEmail(body.contactEmail) ? body.contactEmail!.trim().toLowerCase() : (c.env.SUPPORT_EMAIL ?? "tiktreeapp@gmail.com");
  const placementType = body.placementType ?? "standard";
  const slug = await uniqueProductSlug(c.env.DB, productName);
  const logoUrl = sanitizeHttpsUrl(body.logoUrl) ?? metadata.logoUrl ?? faviconUrl(productUrl);

  const existingProduct = await c.env.DB.prepare("SELECT id FROM products WHERE normalized_url = ?").bind(normalizedUrl).first<{ id: string }>();
  const finalProductId = existingProduct?.id ?? productId;
  const existingListing = existingProduct
    ? await c.env.DB.prepare("SELECT id, owner_id, status, paid_amount FROM listings WHERE product_id = ? AND week_id = ? AND placement_type = ?")
      .bind(finalProductId, week.id, placementType)
      .first<{ id: string; owner_id: string; status: string; paid_amount: number }>()
    : null;
  if (existingListing?.status === "pending") {
    return c.json({ error: "This product already has the same placement type in this week" }, 409);
  }
  if (existingListing?.status === "active" && existingListing.owner_id !== ownerId) {
    return c.json({ error: "This URL is already listed this week. Only the original submitter can raise it by paying the difference." }, 409);
  }
  const pendingPayment = existingListing
    ? await c.env.DB.prepare("SELECT id FROM payments WHERE listing_id = ? AND status = 'pending'").bind(existingListing.id).first()
    : null;
  if (pendingPayment) return c.json({ error: "This product already has a pending checkout" }, 409);

  const finalListingId = existingListing?.id ?? listingId;
  const currentListingAmount = existingListing?.status === "active" ? Number(existingListing.paid_amount) : 0;
  if (existingListing?.status === "active" && amountCents < currentListingAmount + minListingCents) {
    return c.json({ error: "The new amount must be at least $1 above this product's current weekly amount" }, 400);
  }
  const chargeAmountCents = Math.max(minListingCents, amountCents - currentListingAmount);

  try {
    const statements: D1PreparedStatement[] = [];
    if (!existingProduct) {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO products
            (id, name, slug, url, normalized_url, short_description, full_description, logo_url, screenshots_json, product_type,
             category, platforms_json, pricing_model, maker_name, maker_x_handle, contact_email, launch_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          finalProductId,
          productName,
          slug,
          productUrl.toString(),
          normalizedUrl,
          shortDescription,
          fullDescription,
          logoUrl,
          JSON.stringify(screenshots),
          productType,
          cleanText(category, 80),
          JSON.stringify(platforms),
          cleanText(body.pricingModel ?? "Freemium", 80),
          makerName,
          cleanOptionalHandle(body.makerXHandle),
          contactEmail,
          body.launchDate || null
        )
      );
    } else {
      statements.push(
        c.env.DB.prepare(
          `UPDATE products
           SET name = ?, short_description = ?, full_description = ?, logo_url = ?, product_type = ?, category = ?, platforms_json = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).bind(
          productName,
          shortDescription,
          fullDescription,
          logoUrl,
          productType,
          cleanText(category, 80),
          JSON.stringify(platforms),
          finalProductId
        )
      );
    }
    statements.push(
      existingListing
        ? c.env.DB.prepare(
          `UPDATE listings
           SET owner_id = CASE WHEN status = 'active' THEN owner_id ELSE ? END,
             paid_amount = CASE WHEN status = 'active' THEN paid_amount ELSE ? END, currency = ?, rank = CASE WHEN status = 'active' THEN rank ELSE NULL END,
             status = CASE WHEN status = 'active' THEN 'active' ELSE 'pending' END,
             starts_at = CASE WHEN status = 'active' THEN starts_at ELSE ? END,
             expires_at = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).bind(ownerId, amountCents, body.currency ?? "USD", week.starts_at, week.ends_at, finalListingId)
        : c.env.DB.prepare(
          `INSERT INTO listings
            (id, product_id, week_id, owner_id, placement_type, paid_amount, currency, rank, status, starts_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'pending', ?, ?)`
        ).bind(finalListingId, finalProductId, week.id, ownerId, placementType, amountCents, body.currency ?? "USD", week.starts_at, week.ends_at),
      c.env.DB.prepare(
        `INSERT INTO payments
          (id, listing_id, provider, provider_order_id, amount, currency, status)
         VALUES (?, ?, 'creem', ?, ?, ?, 'pending')`
      ).bind(paymentId, finalListingId, paymentId, chargeAmountCents, body.currency ?? "USD")
    );
    await c.env.DB.batch(statements);
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes("unique")) {
      return c.json({ error: "This product already has the same placement type in this week" }, 409);
    }
    throw error;
  }

  if (c.env.FREE_LISTINGS_ENABLED === "true") {
    await activateFreeListing(c.env.DB, {
      paymentId,
      listingId: finalListingId,
      amountCents: chargeAmountCents,
      weekId: String(week.id)
    });
    return c.json({
      listingId: finalListingId,
      paymentId,
      provider: "free",
      checkoutUrl: null,
      chargeAmountCents: 0,
      targetAmountCents: amountCents,
      expiresAt: week.ends_at
    });
  }

  try {
    const checkout = await createCreemCheckout(c.env, {
      paymentId,
      listingId: finalListingId,
      weekId: week.id,
      weekSlug: String(week.slug),
      placementType,
      amountCents: chargeAmountCents,
      currency: body.currency ?? "USD",
      productName,
      expiresAt: String(week.ends_at),
      appUrl: new URL(c.req.url).origin
    });
    await c.env.DB.prepare("UPDATE payments SET provider_order_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(checkout.checkoutId, paymentId)
      .run();
    return c.json({
      listingId: finalListingId,
      paymentId,
      provider: "creem",
      checkoutId: checkout.checkoutId,
      checkoutUrl: checkout.checkoutUrl,
      chargeAmountCents,
      targetAmountCents: amountCents,
      expiresAt: week.ends_at
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Creem checkout failed";
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE payments SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(paymentId),
      c.env.DB.prepare("UPDATE listings SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").bind(finalListingId)
    ]);
    return c.json({ error: message }, 502);
  }
});

async function activateFreeListing(db: D1Database, input: { paymentId: string; listingId: string; amountCents: number; weekId: string }) {
  await db.batch([
    db.prepare(
      `UPDATE payments
       SET provider = 'free', status = 'paid', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending'`
    ).bind(input.paymentId),
    db.prepare(
      `UPDATE listings
       SET paid_amount = CASE WHEN status = 'active' THEN paid_amount + ? ELSE paid_amount END,
         status = 'active', starts_at = COALESCE(starts_at, CURRENT_TIMESTAMP),
         expires_at = COALESCE(expires_at, (SELECT ends_at FROM weeks WHERE id = week_id)), updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('pending', 'active')`
    ).bind(input.amountCents, input.listingId)
  ]);
  await recalculateWeekRanks(db, input.weekId);
}

app.post("/api/listings/:id/click", async (c) => {
  const listingId = c.req.param("id");
  if (!isUuid(listingId)) return c.json({ error: "Invalid listing id" }, 400);
  const listing = await c.env.DB.prepare("SELECT id, product_id, week_id FROM listings WHERE id = ? AND status = 'active'")
    .bind(listingId)
    .first<{ id: string; product_id: string; week_id: string }>();
  if (!listing) return c.json({ error: "Listing not found" }, 404);
  const visitorHash = await sha256([
    c.req.header("CF-Connecting-IP") ?? "",
    c.req.header("User-Agent") ?? "",
    new Date().toISOString().slice(0, 10)
  ].join("|"));
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO analytics_events (id, listing_id, product_id, week_id, event_type, visitor_hash) VALUES (?, ?, ?, ?, 'click', ?)"
    ).bind(crypto.randomUUID(), listing.id, listing.product_id, listing.week_id, visitorHash),
    c.env.DB.prepare("UPDATE listings SET clicks_count = clicks_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(listing.id)
  ]);
  return c.json({ received: true });
});

app.get("/api/me/listings", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT l.*, p.name, p.url, w.slug AS week_slug
     FROM listings l
     JOIN products p ON p.id = l.product_id
     JOIN weeks w ON w.id = l.week_id
     WHERE l.owner_id = ?
     ORDER BY l.created_at DESC`
  ).bind(c.get("ownerId")).all();
  return c.json({ listings: rows.results });
});

app.get("/api/payments/:id/status", async (c) => {
  const paymentId = c.req.param("id");
  if (!isUuid(paymentId)) return c.json({ error: "Invalid payment id" }, 400);
  const payment = await c.env.DB.prepare(
    `SELECT pay.id, pay.status, pay.amount, pay.currency, pay.provider_order_id, pay.paid_at, l.status AS listing_status
     FROM payments pay
     JOIN listings l ON l.id = pay.listing_id
     WHERE pay.id = ? AND l.owner_id = ?`
  ).bind(paymentId, c.get("ownerId")).first();
  if (!payment) return c.json({ error: "Payment not found" }, 404);
  return c.json(payment);
});

app.post("/api/webhooks/creem", async (c) => {
  const rawBody = await c.req.text();
  const event = JSON.parse(rawBody) as CreemWebhookEvent;
  const verified = await verifyCreemWebhook(c.env, c.req.raw, rawBody);
  if (!verified) return c.json({ error: "Invalid webhook signature" }, 401);

  const eventId = event.id;
  const eventType = event.eventType ?? event.type ?? "unknown";
  if (!eventId) return c.json({ received: true, ignored: true });

  const inserted = await c.env.DB.prepare(
    "INSERT OR IGNORE INTO webhook_events (id, provider_event_id, event_type) VALUES (?, ?, ?)"
  ).bind(crypto.randomUUID(), eventId, eventType).run();
  if ((inserted.meta.changes ?? 0) < 1) return c.json({ received: true, duplicate: true });

  if (eventType === "checkout.completed") {
    const parsed = parseCreemCheckoutEvent(event);
    if (parsed.paymentId) {
      await activatePaidListing(c.env.DB, {
        providerEventId: eventId,
        paymentId: parsed.paymentId,
        providerOrderId: parsed.providerOrderId ?? eventId,
        providerCustomerId: parsed.customerId,
        amountCents: parsed.amountCents,
        currency: parsed.currency,
        customerEmail: parsed.customerEmail,
        emailApiKey: c.env.EMAIL_API_KEY ?? null,
        emailFrom: c.env.EMAIL_FROM ?? "OutbidProduct <tiktreeapp@gmail.com>",
        supportEmail: c.env.SUPPORT_EMAIL ?? "tiktreeapp@gmail.com"
      });
    }
  } else if (eventType === "refund.created" || eventType === "dispute.created") {
    const parsed = parseCreemCheckoutEvent(event);
    if (parsed.paymentId) await markPaymentException(c.env.DB, parsed.paymentId, eventType === "refund.created" ? "refunded" : "disputed");
  }

  await c.env.DB.prepare("UPDATE webhook_events SET processed_at = CURRENT_TIMESTAMP WHERE provider_event_id = ?").bind(eventId).run();
  return c.json({ received: true });
});

async function activatePaidListing(db: D1Database, input: { providerEventId: string; paymentId: string; providerOrderId: string; providerCustomerId: string | null; amountCents: number | null; currency: string | null; customerEmail: string | null; emailApiKey: string | null; emailFrom: string; supportEmail: string }) {
  const payment = await db.prepare(
    `SELECT pay.*, l.id AS listing_id, l.week_id, l.paid_amount, l.currency AS listing_currency, l.status AS listing_status,
       l.expires_at, p.name AS product_name, p.contact_email
     FROM payments pay
     JOIN listings l ON l.id = pay.listing_id
     JOIN products p ON p.id = l.product_id
     WHERE pay.id = ?`
  ).bind(input.paymentId).first<Record<string, string | number | null>>();
  if (!payment || payment.status !== "pending") return;
  if (input.amountCents !== null && input.amountCents !== Number(payment.amount)) {
    await db.batch([
      db.prepare("UPDATE payments SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(input.paymentId),
      db.prepare("UPDATE listings SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").bind(payment.listing_id)
    ]);
    throw new Error("Creem amount mismatch");
  }

  await db.batch([
    db.prepare(
      `UPDATE payments
       SET provider_order_id = ?, provider_customer_id = ?, status = 'paid', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('pending', 'active')`
    ).bind(input.providerOrderId, input.providerCustomerId, input.paymentId),
    db.prepare(
      `UPDATE listings
       SET paid_amount = CASE WHEN status = 'active' THEN paid_amount + ? ELSE paid_amount END,
         status = 'active', starts_at = COALESCE(starts_at, CURRENT_TIMESTAMP),
         expires_at = COALESCE(expires_at, (SELECT ends_at FROM weeks WHERE id = week_id)), updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending'`
    ).bind(Number(payment.amount), payment.listing_id)
  ]);
  await recalculateWeekRanks(db, String(payment.week_id));
  await sendConfirmationEmail({
    emailApiKey: input.emailApiKey,
    from: input.emailFrom,
    to: String(payment.contact_email),
    productName: String(payment.product_name),
    expiresAt: String(payment.expires_at),
    supportEmail: input.supportEmail
  });
}

async function markPaymentException(db: D1Database, paymentId: string, status: "refunded" | "disputed") {
  const payment = await db.prepare("SELECT listing_id FROM payments WHERE id = ?").bind(paymentId).first<{ listing_id: string }>();
  if (!payment) return;
  await db.batch([
    db.prepare("UPDATE payments SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, paymentId),
    db.prepare("UPDATE listings SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, payment.listing_id)
  ]);
}

async function ensureCurrentWeek(db: D1Database) {
  const range = currentWeekRange();
  const slug = currentWeekSlug(range.startsAt);
  const existing = await db.prepare("SELECT * FROM weeks WHERE slug = ?").bind(slug).first<Record<string, string>>();
  if (existing) return existing;
  const id = crypto.randomUUID();
  await db.prepare(
    "INSERT INTO weeks (id, slug, title, starts_at, ends_at, status) VALUES (?, ?, ?, ?, ?, 'open')"
  ).bind(id, slug, "This Week", range.startsAt.toISOString(), range.endsAt.toISOString()).run();
  return (await db.prepare("SELECT * FROM weeks WHERE id = ?").bind(id).first<Record<string, string>>())!;
}

async function refreshWeekStatuses(db: D1Database) {
  await db.batch([
    db.prepare("UPDATE weeks SET status = 'archived' WHERE ends_at < CURRENT_TIMESTAMP AND status != 'archived'"),
    db.prepare("UPDATE listings SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE expires_at < CURRENT_TIMESTAMP AND status = 'active'")
  ]);
}

async function recalculateWeekRanks(db: D1Database, weekId: string) {
  const rows = await db.prepare(
    `SELECT l.id
     FROM listings l
     LEFT JOIN (
       SELECT listing_id, MAX(paid_at) AS paid_at
       FROM payments
       WHERE status = 'paid'
       GROUP BY listing_id
     ) p ON p.listing_id = l.id
     WHERE l.week_id = ? AND l.status = 'active'
     ORDER BY CASE l.placement_type WHEN 'featured' THEN 2 ELSE 1 END DESC, l.paid_amount DESC, p.paid_at DESC, l.created_at DESC, l.id ASC`
  ).bind(weekId).all<{ id: string }>();
  const statements = rows.results.map((row, index) => db.prepare("UPDATE listings SET rank = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(index + 1, row.id));
  if (statements.length) await db.batch(statements);
}

async function createCreemCheckout(env: Bindings, input: { paymentId: string; listingId: string; weekId: string; weekSlug: string; placementType: PlacementType; amountCents: number; currency: string; productName: string; expiresAt: string; appUrl: string }) {
  const productId = env.CREEM_PRODUCT_ID_LISTING;
  if (!env.CREEM_API_KEY || !productId) {
    throw new Error("Creem is not configured. Set CREEM_API_KEY and CREEM_PRODUCT_ID_LISTING.");
  }
  const adapter = new CreemAdapter(env.CREEM_API_KEY, productId, env.CREEM_API_BASE ?? "https://api.creem.io");
  const publicUrl = env.PUBLIC_SITE_URL ?? env.APP_URL ?? input.appUrl;
  return adapter.createCheckout({
    orderId: input.paymentId,
    productId,
    amountCents: input.amountCents,
    currency: input.currency,
    description: `OutbidProduct ${placementLabel(input.placementType)} for ${input.productName} through ${input.expiresAt}`,
    successUrl: withRequestId(env.CREEM_SUCCESS_URL || `${publicUrl}/payment/success`, input.paymentId),
    cancelUrl: withRequestId(env.CREEM_CANCEL_URL || `${publicUrl}/payment/cancel`, input.paymentId),
    metadata: {
      payment_id: input.paymentId,
      listing_id: input.listingId,
      week_id: input.weekId,
      week_slug: input.weekSlug,
      placement_type: input.placementType,
      rights: "listing_and_placement_only",
      expires_at: input.expiresAt
    }
  });
}

function parseCreemCheckoutEvent(event: CreemWebhookEvent) {
  const object = event.object;
  const order = object?.order;
  const metadata = object?.metadata ?? event.data?.metadata;
  const paymentId = object?.request_id ?? event.data?.request_id ?? event.data?.order_id ?? stringMeta(metadata, "payment_id") ?? stringMeta(metadata, "order_id") ?? null;
  const customer = order?.customer ?? object?.customer;
  const customerEmail = event.data?.customer_email ?? (typeof customer === "object" ? customer.email : null) ?? null;
  const customerId = event.data?.customer_id ?? (typeof customer === "object" ? customer.id : typeof customer === "string" ? customer : null) ?? null;
  return {
    paymentId,
    providerOrderId: order?.id ?? event.data?.payment_id ?? object?.id ?? null,
    customerId,
    customerEmail,
    amountCents: typeof order?.amount === "number" ? order.amount : typeof event.data?.amount === "number" ? event.data.amount : null,
    currency: order?.currency ?? event.data?.currency ?? null
  };
}

function validateListingRequest(body: ListingRequest): { ok: true; productUrl: URL } | { ok: false; error: string } {
  const productUrl = parsePublicUrl(body.productUrl ?? body.url ?? "");
  if (!productUrl) return { ok: false, error: "Invalid product URL" };
  if (isSocialMediaUrl(productUrl)) return { ok: false, error: "Social media profile URLs are not supported" };
  if (body.placementType && !["standard", "featured"].includes(body.placementType)) return { ok: false, error: "Invalid placement type" };
  if (body.productType && !["Website", "Web App", "Mobile App", "AI Tool", "SaaS", "Developer Tool"].includes(body.productType)) return { ok: false, error: "Invalid product type" };
  return { ok: true, productUrl };
}

function parsePublicUrl(value: string) {
  try {
    const url = new URL(value.trim().startsWith("http") ? value.trim() : `https://${value.trim()}`);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    if (!url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

async function fetchProductMetadata(productUrl: URL) {
  try {
    const response = await fetch(productUrl.toString(), {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "OutbidProductBot/1.0 (+https://outbidproduct.lol)"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) return {};
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/html")) return {};
    const html = (await response.text()).slice(0, 120000);
    if (isBlockedMetadataPage(html)) return {};
    const title = firstNonEmpty(metaContent(html, "property", "og:title"), metaContent(html, "name", "twitter:title"), titleContent(html));
    const description = firstNonEmpty(
      metaContent(html, "name", "description"),
      metaContent(html, "property", "og:description"),
      metaContent(html, "name", "twitter:description"),
      metaContent(html, "itemprop", "description")
    );
    const imageUrl = firstNonEmpty(metaContent(html, "property", "og:image"), metaContent(html, "name", "twitter:image"));
    const icon = inferProductType(productUrl) === "Mobile App"
      ? firstNonEmpty(linkHref(html, "apple-touch-icon"), imageUrl, linkHref(html, "icon"), linkHref(html, "shortcut icon"))
      : firstNonEmpty(linkHref(html, "icon"), linkHref(html, "shortcut icon"), linkHref(html, "apple-touch-icon"));
    return {
      title: cleanText(title ?? readableNameFromUrl(productUrl), 120),
      description: cleanText(description ?? "", 220),
      imageUrl: absolutizeUrl(imageUrl, productUrl),
      logoUrl: absolutizeUrl(icon, productUrl) ?? faviconUrl(productUrl)
    };
  } catch {
    return {};
  }
}

async function uniqueProductSlug(db: D1Database, name: string) {
  const base = slugify(name);
  for (let index = 0; index < 20; index += 1) {
    const slug = index === 0 ? base : `${base}-${index + 1}`;
    const existing = await db.prepare("SELECT id FROM products WHERE slug = ?").bind(slug).first();
    if (!existing) return slug;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

function currentWeekRange(anchor = new Date()) {
  const date = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()));
  const day = date.getUTCDay();
  const wednesdayOffset = day >= 3 ? 3 - day : -4 - day;
  const startsAt = new Date(date);
  startsAt.setUTCDate(date.getUTCDate() + wednesdayOffset);
  startsAt.setUTCHours(0, 0, 0, 0);
  const endsAt = new Date(startsAt);
  endsAt.setUTCDate(startsAt.getUTCDate() + 7);
  endsAt.setUTCHours(0, 0, 0, 0);
  return { startsAt, endsAt };
}

function currentWeekSlug(startsAt: Date) {
  return `week-${startsAt.toISOString().slice(0, 10)}`;
}

async function ensureOwner(db: D1Database, sessionToken?: string) {
  if (sessionToken) {
    const tokenHash = await sha256(sessionToken);
    const session = await db.prepare("SELECT owner_id FROM sessions WHERE token_hash = ? AND expires_at > CURRENT_TIMESTAMP").bind(tokenHash).first<{ owner_id: string }>();
    if (session) {
      await db.prepare("UPDATE sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE token_hash = ?").bind(tokenHash).run();
      return { ownerId: session.owner_id };
    }
  }
  const ownerId = await createUniqueOwnerId(db);
  const sessionId = crypto.randomUUID();
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO owners (id) VALUES (?)").bind(ownerId),
    db.prepare("INSERT INTO sessions (id, owner_id, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+180 days'))").bind(sessionId, ownerId, await sha256(token))
  ]);
  return { ownerId, sessionToken: token };
}

async function createUniqueOwnerId(db: D1Database) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const id = `10${Math.floor(Math.random() * 1_000_000).toString().padStart(6, "0")}`;
    const existing = await db.prepare("SELECT id FROM owners WHERE id = ?").bind(id).first();
    if (!existing) return id;
  }
  throw new Error("Unable to allocate unique owner id");
}

async function scheduled(_: ScheduledController, env: Bindings) {
  const current = await ensureCurrentWeek(env.DB);
  await refreshWeekStatuses(env.DB);
  await recalculateWeekRanks(env.DB, String(current.id));
}

function splitCsv(value: string) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function cleanText(value: string | null | undefined, maxLength: number) {
  const cleaned = (value ?? "").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1).trim()}...` : cleaned;
}

function cleanOptionalHandle(value?: string) {
  const cleaned = value?.trim().replace(/^@/, "");
  return cleaned || null;
}

function sanitizeHttpsUrl(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizeUrl(url: URL) {
  return canonicalProductUrl(url).toString().replace(/\/$/, "").toLowerCase();
}

function canonicalProductUrl(input: URL) {
  const url = new URL(input.toString());
  url.hash = "";
  url.search = "";
  return url;
}

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || `product-${Date.now()}`;
}

function readableNameFromUrl(url: URL) {
  const host = url.hostname.replace(/^www\./, "");
  return host.split(".")[0].replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function faviconUrl(url: URL) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=128`;
}

function inferProductType(url: URL): ProductType {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return host === "apps.apple.com" || host === "play.google.com" ? "Mobile App" : "Website";
}

function inferAppPlatforms(url: URL) {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "apps.apple.com") return ["iOS"];
  if (host === "play.google.com") return ["Android"];
  return ["iOS", "Android"];
}

function isSocialMediaUrl(url: URL) {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return [
    "x.com",
    "twitter.com",
    "instagram.com",
    "facebook.com",
    "fb.com",
    "tiktok.com",
    "threads.net",
    "linkedin.com",
    "youtube.com",
    "youtu.be",
    "reddit.com",
    "pinterest.com",
    "snapchat.com"
  ].some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function placementLabel(value: PlacementType) {
  return value === "featured" ? "Featured Listing" : "Standard Listing";
}

function withRequestId(value: string, requestId: string) {
  const url = new URL(value);
  url.searchParams.set("request_id", requestId);
  return url.toString();
}

function isEmail(value: string | undefined) {
  return Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()));
}

function stringMeta(metadata: Record<string, unknown> | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" ? value : null;
}

function firstNonEmpty(...values: Array<string | null | undefined>) {
  return values.find((value) => value && value.trim())?.trim() ?? null;
}

function metaContent(html: string, attr: "property" | "name" | "itemprop", key: string) {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = tagAttributes(match[0]);
    if (attrs[attr]?.toLowerCase() === key.toLowerCase() && attrs.content) return decodeHtml(attrs.content);
  }
  return null;
}

function linkHref(html: string, rel: string) {
  const wanted = rel.toLowerCase();
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = tagAttributes(match[0]);
    const rels = attrs.rel?.toLowerCase().split(/\s+/) ?? [];
    if (rels.includes(wanted) && attrs.href) return decodeHtml(attrs.href);
  }
  return null;
}

function titleContent(html: string) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? decodeHtml(match[1]) : null;
}

function tagAttributes(tag: string) {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function isBlockedMetadataPage(html: string) {
  const title = titleContent(html)?.toLowerCase() ?? "";
  const body = html.slice(0, 8000).toLowerCase();
  return title.includes("security checkpoint") || body.includes("we're verifying your browser");
}

function absolutizeUrl(value: string | null | undefined, base: URL) {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function sha256(value: string) {
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyCreemWebhook(env: Bindings, request: Request, rawBody: string) {
  if (!env.CREEM_WEBHOOK_SECRET) return false;
  const signature = request.headers.get("creem-signature");
  if (!signature) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.CREEM_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, hexToBytes(signature), new TextEncoder().encode(rawBody));
}

function hexToBytes(hex: string) {
  const clean = hex.replace(/^sha256=/, "");
  return new Uint8Array(clean.match(/.{1,2}/g)?.map((byte) => Number.parseInt(byte, 16)) ?? []);
}

function listingConfirmationEmail(input: { productName: string; expiresAt: string; supportEmail: string }) {
  return {
    subject: `Your OutbidProduct listing is active: ${input.productName}`,
    text: [
      `Your weekly product listing for ${input.productName} is now active.`,
      `Your listing and placement rights continue until ${input.expiresAt}.`,
      "Payments cover product listing and placement only. We do not guarantee clicks, traffic, downloads, sales, or conversions.",
      `Support: ${input.supportEmail}`
    ].join("\n\n")
  };
}

async function sendConfirmationEmail(input: { emailApiKey: string | null; from: string; to: string; productName: string; expiresAt: string; supportEmail: string }) {
  const message = listingConfirmationEmail(input);
  if (!input.emailApiKey) return;
  void input.from;
  void input.to;
  void message;
  // Provider-specific email transport is intentionally isolated here.
  // Wire EMAIL_API_KEY to the selected email API before enabling outbound sends.
}

export default {
  fetch: app.fetch,
  scheduled
};
