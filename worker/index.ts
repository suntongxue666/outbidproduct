import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { CreemAdapter } from "./payments";

type Bindings = {
  DB: D1Database;
  AVATARS: R2Bucket;
  APP_URL: string;
  MIN_BID_CENTS: string;
  MIN_INCREMENT_CENTS: string;
  MAX_GROUP_SIZE: string;
  OPEN_NEXT_GROUP_AT: string;
  MIN_VISIBLE_GROUP_SIZE: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
  CREEM_API_KEY?: string;
  CREEM_API_BASE?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_WEBHOOK_SECRET?: string;
};

type Variables = {
  ownerId: string;
};

type Platform = "instagram" | "tiktok" | "x" | "facebook" | "youtube" | "threads" | "reddit";
type ProfileMetadata = {
  displayName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("*", async (c, next) => {
  if (c.req.path.startsWith("/api/webhooks/")) {
    await next();
    return;
  }
  const ownerId = await ensureOwner(c.env.DB, getCookie(c, "obs_session"));
  c.set("ownerId", ownerId.ownerId);
  if (ownerId.sessionToken) {
    setCookie(c, "obs_session", ownerId.sessionToken, {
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

app.post("/api/profile/preview", async (c) => {
  const body = await c.req.json<{ input: string }>();
  const parsed = parseProfileInput(body.input);
  if (!parsed) return c.json({ error: "Unsupported social profile URL" }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id, owner_id, platform, username, display_name, bio, profile_url, avatar_url, followers_count, following_count, posts_count, is_verified FROM social_profiles WHERE platform = ? AND normalized_username = ?"
  )
    .bind(parsed.platform, parsed.normalizedUsername)
    .first();

  if (existing) {
    return c.json({ error: "This profile is already listed" }, 409);
  }

  const fetched = await fetchPublicProfile(parsed);
  return c.json({
    platform: parsed.platform,
    username: parsed.username,
    normalizedUsername: parsed.normalizedUsername,
    profileUrl: parsed.profileUrl,
    displayName: fetched.displayName,
    bio: fetched.bio,
    avatarUrl: fetched.avatarUrl,
    followersCount: fetched.followersCount,
    followingCount: fetched.followingCount,
    postsCount: fetched.postsCount,
    isVerified: Boolean(fetched.isVerified),
    existingProfileId: null
  });
});

app.get("/api/groups", async (c) => {
  const groups = await c.env.DB.prepare(
    "SELECT id, group_number, status, member_count, max_members, visible_min_members FROM bid_groups WHERE status IN ('warming', 'open', 'full') ORDER BY group_number ASC"
  ).all();
  return c.json({ groups: groups.results });
});

app.get("/api/groups/:number", async (c) => {
  const number = Number(c.req.param("number"));
  const group = await c.env.DB.prepare("SELECT id, group_number, status, member_count, max_members, visible_min_members FROM bid_groups WHERE group_number = ?")
    .bind(number)
    .first<{ id: string }>();
  if (!group) return c.json({ error: "Group not found" }, 404);

  const profiles = await c.env.DB.prepare(
    `SELECT p.id, p.owner_id, p.platform, p.username, p.display_name, p.bio, p.profile_url, p.avatar_url, p.fallback_avatar_bg, p.fallback_avatar_emoji,
      p.followers_count, p.following_count, p.posts_count, p.is_verified, p.total_bid_cents, p.bid_reached_at,
      COALESCE(clicks.clicks, 0) AS clicks
     FROM social_profiles p
     LEFT JOIN (
       SELECT profile_id, COUNT(*) AS clicks
       FROM analytics_events
       WHERE event_type = 'click'
       GROUP BY profile_id
     ) clicks ON clicks.profile_id = p.id
     WHERE p.group_id = ? AND p.status = 'active'
     ORDER BY p.total_bid_cents DESC, p.bid_reached_at ASC, p.id ASC
     LIMIT 100`
  )
    .bind(group.id)
    .all();

  return c.json({ group, profiles: profiles.results });
});

app.post("/api/profiles/:id/click", async (c) => {
  const profileId = c.req.param("id");
  if (!isUuid(profileId)) return c.json({ error: "Invalid profile id" }, 400);

  const profile = await c.env.DB.prepare("SELECT id, group_id FROM social_profiles WHERE id = ? AND status = 'active'")
    .bind(profileId)
    .first<{ id: string; group_id: string }>();
  if (!profile) return c.json({ error: "Profile not found" }, 404);

  const visitorHash = await sha256(
    [
      c.req.header("CF-Connecting-IP") ?? "",
      c.req.header("User-Agent") ?? "",
      new Date().toISOString().slice(0, 10)
    ].join("|")
  );
  await c.env.DB.prepare("INSERT INTO analytics_events (id, profile_id, group_id, event_type, visitor_hash) VALUES (?, ?, ?, 'click', ?)")
    .bind(crypto.randomUUID(), profile.id, profile.group_id, visitorHash)
    .run();

  const clicks = await c.env.DB.prepare("SELECT COUNT(*) AS clicks FROM analytics_events WHERE profile_id = ? AND event_type = 'click'")
    .bind(profile.id)
    .first<{ clicks: number }>();
  return c.json({ clicks: clicks?.clicks ?? 0 });
});

app.post("/api/orders", async (c) => {
  const body = await c.req.json<{
    input: string;
    amountCents: number;
    currency?: string;
    paymentProvider?: "paypal" | "creem" | "free";
    avatarUrl?: string;
  }>();
  const parsed = parseProfileInput(body.input);
  if (!parsed) return c.json({ error: "Unsupported social profile URL" }, 400);

  const amountCents = Math.trunc(body.amountCents);
  if (!Number.isInteger(amountCents) || amountCents < numberEnv(c.env.MIN_BID_CENTS, 100)) {
    return c.json({ error: "Bid is below minimum" }, 400);
  }

  const ownerId = c.get("ownerId");
  const existing = await c.env.DB.prepare("SELECT id, owner_id, group_id FROM social_profiles WHERE platform = ? AND normalized_username = ?")
    .bind(parsed.platform, parsed.normalizedUsername)
    .first<{ id: string; owner_id: string; group_id: string }>();

  const provider = body.paymentProvider ?? "creem";
  if (existing && provider === "free") {
    return c.json({ error: "This profile is already listed" }, 409);
  }
  if (existing && existing.owner_id !== ownerId) {
    return c.json({ error: "Profile is already listed by another payer" }, 409);
  }
  if (existing && amountCents < numberEnv(c.env.MIN_INCREMENT_CENTS, 100)) {
    return c.json({ error: "Top-up is below minimum increment" }, 400);
  }

  const orderId = crypto.randomUUID();
  const draft = {
    ...parsed,
    ...(await fetchPublicProfile(parsed)),
    avatarUrl: sanitizeAvatarUrl(body.avatarUrl)
  };

  const orderType = existing ? "top_up" : "initial";
  const targetGroup = existing ? null : await chooseWritableGroup(c.env.DB, runtimeGroupConfig(c.env));
  const groupId = existing?.group_id ?? targetGroup?.id ?? null;
  const minimumRequiredCents = provider === "free"
    ? numberEnv(c.env.MIN_BID_CENTS, 100)
    : existing
      ? numberEnv(c.env.MIN_INCREMENT_CENTS, 100)
      : await minimumInitialBidCents(c.env.DB, groupId, numberEnv(c.env.MIN_BID_CENTS, 100), numberEnv(c.env.MIN_INCREMENT_CENTS, 100));

  if (amountCents < minimumRequiredCents) {
    return c.json({ error: "Bid is below required amount", minimumRequiredCents }, 400);
  }

  await c.env.DB.prepare(
    `INSERT INTO orders
      (id, owner_id, profile_id, group_id, platform, username, order_type, amount_cents, currency, status, payment_provider, profile_draft_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  )
    .bind(
      orderId,
      ownerId,
      existing?.id ?? null,
      groupId,
      parsed.platform,
      parsed.username,
      orderType,
      amountCents,
      body.currency ?? "USD",
      provider,
      JSON.stringify(draft)
    )
    .run();

  if (provider === "free") {
    try {
      await applyPaidOrder(c.env.DB, {
        provider: "free",
        eventId: `free:${orderId}`,
        orderId,
        providerPaymentId: `free_${orderId}`,
        payerEmail: null,
        ...runtimeGroupConfig(c.env)
      });
    } catch (error) {
      await c.env.DB.prepare("UPDATE orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(orderId).run();
      if (error instanceof Error && error.message.toLowerCase().includes("unique")) {
        return c.json({ error: "This profile is already listed" }, 409);
      }
      throw error;
    }
    return c.json({
      orderId,
      provider,
      status: "paid",
      minimumRequiredCents
    });
  }

  if (provider === "creem") {
    try {
      const checkout = await createCreemCheckout(c.env, {
        orderId,
        amountCents,
        currency: body.currency ?? "USD",
        description: `OutbidSocial ${orderType === "initial" ? "initial bid" : "top-up"} for @${parsed.username}`,
        appUrl: new URL(c.req.url).origin,
        listingId: existing?.id ?? `draft_${orderId}`,
        groupId,
        paymentType: orderType === "initial" ? "initial_bid" : "top_up"
      });
      await c.env.DB.prepare("UPDATE orders SET provider_checkout_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(checkout.checkoutId, orderId).run();
      return c.json({
        orderId,
        provider,
        checkoutId: checkout.checkoutId,
        checkoutUrl: checkout.checkoutUrl,
        minimumRequiredCents
      });
    } catch (error) {
      await c.env.DB.prepare("UPDATE orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(orderId).run();
      return c.json({ error: error instanceof Error ? error.message : "Creem checkout failed" }, 502);
    }
  }

  return c.json({
    orderId,
    provider,
    checkoutUrl: `${c.env.APP_URL}/pay/${provider}?order_id=${orderId}`,
    note: "Create the provider checkout with this order id in metadata. Do not mark paid until webhook verification succeeds."
  });
});

app.post("/api/webhooks/paypal", async (c) => {
  const rawBody = await c.req.text();
  const event = JSON.parse(rawBody) as { id?: string; event_type?: string; resource?: { custom_id?: string; invoice_id?: string; amount?: { value?: string; currency_code?: string }; payer?: { email_address?: string } } };

  const verified = await verifyPayPalWebhook(c.env, c.req.raw, rawBody);
  if (!verified) return c.json({ error: "Invalid webhook signature" }, 401);

  const orderId = event.resource?.custom_id ?? event.resource?.invoice_id;
  if (!event.id || !orderId || event.event_type !== "CHECKOUT.ORDER.APPROVED") {
    return c.json({ received: true, ignored: true });
  }

  await applyPaidOrder(c.env.DB, {
    provider: "paypal",
    eventId: event.id,
    orderId,
    providerPaymentId: event.id,
    payerEmail: event.resource?.payer?.email_address ?? null,
    maxGroupSize: numberEnv(c.env.MAX_GROUP_SIZE, 100),
    openNextGroupAt: numberEnv(c.env.OPEN_NEXT_GROUP_AT, 70),
    minVisibleGroupSize: numberEnv(c.env.MIN_VISIBLE_GROUP_SIZE, 10)
  });

  return c.json({ received: true });
});

app.post("/api/webhooks/creem", async (c) => {
  const rawBody = await c.req.text();
  const event = JSON.parse(rawBody) as CreemWebhookEvent;
  const verified = await verifyCreemWebhook(c.env, c.req.raw, rawBody);
  if (!verified) return c.json({ error: "Invalid webhook signature" }, 401);

  const eventType = event.eventType ?? event.type;
  if (eventType === "refund.created" || eventType === "dispute.created") {
    await markCreemOrderException(c.env.DB, event, eventType);
    return c.json({ received: true });
  }

  if (!event.id || eventType !== "checkout.completed") {
    return c.json({ received: true, ignored: true });
  }

  const creem = parseCreemCheckoutEvent(event);
  if (!creem.orderId) return c.json({ received: true, ignored: true });

  const order = await c.env.DB.prepare("SELECT amount_cents, currency, status FROM orders WHERE id = ?").bind(creem.orderId).first<{ amount_cents: number; currency: string; status: string }>();
  if (!order) return c.json({ received: true, ignored: true });
  if (creem.amountCents !== null && creem.amountCents !== order.amount_cents) {
    await c.env.DB.prepare("UPDATE orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'").bind(creem.orderId).run();
    return c.json({ error: "Creem amount mismatch" }, 400);
  }

  await applyPaidOrder(c.env.DB, {
    provider: "creem",
    eventId: event.id,
    orderId: creem.orderId,
    providerPaymentId: creem.paymentId ?? event.id,
    payerEmail: creem.customerEmail,
    ...runtimeGroupConfig(c.env)
  });
  return c.json({ received: true });
});

app.get("/api/me/listings", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT p.*, g.group_number
     FROM social_profiles p
     JOIN bid_groups g ON g.id = p.group_id
     WHERE p.owner_id = ?
     ORDER BY p.created_at DESC`
  )
    .bind(c.get("ownerId"))
    .all();
  return c.json({ profiles: rows.results });
});

app.get("/api/me/orders", async (c) => {
  const rows = await c.env.DB.prepare("SELECT * FROM orders WHERE owner_id = ? ORDER BY created_at DESC").bind(c.get("ownerId")).all();
  return c.json({ orders: rows.results });
});

app.get("/api/orders/:id/status", async (c) => {
  const orderId = c.req.param("id");
  if (!isUuid(orderId)) return c.json({ error: "Invalid order id" }, 400);
  const order = await c.env.DB.prepare(
    `SELECT id, status, amount_cents, currency, provider_checkout_id, provider_payment_id, paid_at, updated_at
     FROM orders
     WHERE id = ? AND owner_id = ?`
  )
    .bind(orderId, c.get("ownerId"))
    .first();
  if (!order) return c.json({ error: "Order not found" }, 404);
  return c.json(order);
});

app.post("/api/orders/:id/confirm-creem-return", async (c) => {
  const orderId = c.req.param("id");
  if (!isUuid(orderId)) return c.json({ error: "Invalid order id" }, 400);
  if (!c.env.CREEM_API_KEY) return c.json({ error: "Creem is not configured" }, 500);

  const body = await c.req.json<Record<string, string | null | undefined>>();
  const requestId = body.request_id;
  const checkoutId = body.checkout_id;
  const creemOrderId = body.order_id;
  const signature = body.signature;
  if (requestId !== orderId || !checkoutId || !signature) {
    return c.json({ error: "Missing Creem return parameters" }, 400);
  }
  if (body.product_id && body.product_id !== c.env.CREEM_PRODUCT_ID) {
    return c.json({ error: "Creem product mismatch" }, 400);
  }
  const verified = await verifyCreemRedirectSignature(body, c.env.CREEM_API_KEY);
  if (!verified) return c.json({ error: "Invalid Creem return signature" }, 401);

  const order = await c.env.DB.prepare("SELECT id, owner_id, status, provider_checkout_id FROM orders WHERE id = ? AND owner_id = ?")
    .bind(orderId, c.get("ownerId"))
    .first<{ id: string; owner_id: string; status: string; provider_checkout_id: string | null }>();
  if (!order) return c.json({ error: "Order not found" }, 404);
  if (order.provider_checkout_id !== checkoutId) return c.json({ error: "Checkout mismatch" }, 400);
  if (order.status === "paid") return c.json({ status: "paid" });
  if (order.status !== "pending") return c.json({ status: order.status });

  await applyPaidOrder(c.env.DB, {
    provider: "creem",
    eventId: `redirect:${checkoutId}:${creemOrderId ?? orderId}`,
    orderId,
    providerPaymentId: creemOrderId ?? checkoutId,
    payerEmail: null,
    ...runtimeGroupConfig(c.env)
  });

  const updated = await c.env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(orderId).first<{ status: string }>();
  return c.json({ status: updated?.status ?? "pending" });
});

async function applyPaidOrder(
  db: D1Database,
  input: {
    provider: string;
    eventId: string;
    orderId: string;
    providerPaymentId: string;
    payerEmail: string | null;
    maxGroupSize: number;
    openNextGroupAt: number;
    minVisibleGroupSize: number;
  }
) {
  const existingEvent = await db.prepare("SELECT id FROM payment_events WHERE provider = ? AND provider_event_id = ?").bind(input.provider, input.eventId).first();
  if (existingEvent) return;

  const order = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(input.orderId).first<Record<string, string | number | null>>();
  if (!order || order.status !== "pending") return;

  const eventId = crypto.randomUUID();
  await db.prepare("INSERT INTO payment_events (id, provider, provider_event_id, order_id, event_type) VALUES (?, ?, ?, ?, 'paid')")
    .bind(eventId, input.provider, input.eventId, input.orderId)
    .run();

  if (order.profile_id) {
    await db.batch([
      db.prepare(
        `UPDATE social_profiles
         SET total_bid_cents = total_bid_cents + ?, bid_reached_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_id = ?`
      ).bind(order.amount_cents, order.profile_id, order.owner_id),
      db.prepare(
        `UPDATE orders
         SET status = 'paid', provider_payment_id = ?, payer_email = ?, paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).bind(input.providerPaymentId, input.payerEmail, input.orderId),
      db.prepare("UPDATE payment_events SET processed_at = CURRENT_TIMESTAMP WHERE id = ?").bind(eventId)
    ]);
    return;
  }

  const group = order.group_id ? { id: String(order.group_id) } : await chooseWritableGroup(db, input);
  const draft = JSON.parse(String(order.profile_draft_json));
  const fallback = fallbackAvatar(draft.normalizedUsername);
  const profileId = crypto.randomUUID();

  await db.batch([
    db.prepare(
      `INSERT INTO social_profiles
        (id, owner_id, group_id, platform, username, normalized_username, display_name, bio, profile_url, avatar_url,
         fallback_avatar_bg, fallback_avatar_emoji, followers_count, following_count, posts_count, is_verified,
         total_bid_cents, bid_reached_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'active')`
    ).bind(
      profileId,
      order.owner_id,
      group.id,
      draft.platform,
      draft.username,
      draft.normalizedUsername,
      draft.displayName,
      draft.bio,
      draft.profileUrl,
      draft.avatarUrl,
      fallback.bg,
      fallback.emoji,
      draft.followersCount,
      draft.followingCount,
      draft.postsCount,
      draft.isVerified ? 1 : 0,
      order.amount_cents
    ),
    db.prepare("UPDATE bid_groups SET member_count = member_count + 1, status = CASE WHEN member_count + 1 >= max_members THEN 'full' WHEN member_count + 1 >= visible_min_members THEN 'open' ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(group.id),
    db.prepare(
      `UPDATE orders
       SET status = 'paid', profile_id = ?, group_id = ?, provider_payment_id = ?, payer_email = ?, paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).bind(profileId, group.id, input.providerPaymentId, input.payerEmail, input.orderId),
    db.prepare("UPDATE payment_events SET processed_at = CURRENT_TIMESTAMP WHERE id = ?").bind(eventId)
  ]);
}

async function chooseWritableGroup(db: D1Database, config: { maxGroupSize: number; openNextGroupAt: number; minVisibleGroupSize: number }) {
  const group =
    (await db.prepare("SELECT * FROM bid_groups WHERE status IN ('warming', 'open') AND member_count < ? ORDER BY group_number ASC LIMIT 1")
      .bind(config.openNextGroupAt)
      .first<{ id: string }>()) ??
    (await db.prepare("SELECT * FROM bid_groups WHERE status IN ('warming', 'open') AND member_count < max_members ORDER BY group_number ASC LIMIT 1").first<{ id: string }>());

  if (group) return group;

  const last = await db.prepare("SELECT COALESCE(MAX(group_number), 0) as max_group_number FROM bid_groups").first<{ max_group_number: number }>();
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO bid_groups (id, group_number, status, max_members, visible_min_members) VALUES (?, ?, 'warming', ?, ?)")
    .bind(id, (last?.max_group_number ?? 0) + 1, config.maxGroupSize, config.minVisibleGroupSize)
    .run();
  return { id };
}

async function minimumInitialBidCents(db: D1Database, groupId: string | null, floorCents: number, incrementCents: number) {
  if (!groupId) return floorCents;
  const leader = await db.prepare("SELECT total_bid_cents FROM social_profiles WHERE group_id = ? AND status = 'active' ORDER BY total_bid_cents DESC, bid_reached_at ASC, id ASC LIMIT 1")
    .bind(groupId)
    .first<{ total_bid_cents: number }>();
  return Math.max(floorCents, (leader?.total_bid_cents ?? 0) + incrementCents);
}

function runtimeGroupConfig(env: Bindings) {
  return {
    maxGroupSize: numberEnv(env.MAX_GROUP_SIZE, 100),
    openNextGroupAt: numberEnv(env.OPEN_NEXT_GROUP_AT, 70),
    minVisibleGroupSize: numberEnv(env.MIN_VISIBLE_GROUP_SIZE, 10)
  };
}

async function createCreemCheckout(
  env: Bindings,
  input: {
    orderId: string;
    amountCents: number;
    currency: string;
    description: string;
    appUrl: string;
    listingId: string;
    groupId: string | null;
    paymentType: "initial_bid" | "top_up";
  }
) {
  if (!env.CREEM_API_KEY || !env.CREEM_PRODUCT_ID) {
    throw new Error("Creem is not configured. Set CREEM_API_KEY and CREEM_PRODUCT_ID.");
  }
  const adapter = new CreemAdapter(env.CREEM_API_KEY, env.CREEM_PRODUCT_ID, env.CREEM_API_BASE ?? "https://test-api.creem.io");
  return adapter.createCheckout({
    orderId: input.orderId,
    productId: env.CREEM_PRODUCT_ID,
    amountCents: input.amountCents,
    currency: input.currency,
    description: input.description,
    successUrl: `${input.appUrl}/payment/success?request_id=${input.orderId}`,
    cancelUrl: `${input.appUrl}/payment/cancel?request_id=${input.orderId}`,
    metadata: {
      listing_id: input.listingId,
      group_id: input.groupId,
      payment_type: input.paymentType
    }
  });
}

type CreemWebhookEvent = {
  id?: string;
  type?: string;
  eventType?: string;
  object?: {
    id?: string;
    request_id?: string;
    customer?: { email?: string } | string;
    order?: {
      id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      customer?: { email?: string } | string;
    };
    metadata?: Record<string, unknown>;
  };
  data?: {
    order_id?: string;
    request_id?: string;
    customer_email?: string;
    payment_id?: string;
    amount?: number;
    metadata?: Record<string, unknown>;
  };
};

function parseCreemCheckoutEvent(event: CreemWebhookEvent) {
  const object = event.object;
  const order = object?.order;
  const metadata = object?.metadata ?? event.data?.metadata;
  const orderId = object?.request_id ?? event.data?.request_id ?? event.data?.order_id ?? stringMeta(metadata, "order_id") ?? null;
  const customer = order?.customer ?? object?.customer;
  const customerEmail =
    event.data?.customer_email ??
    (typeof customer === "object" ? customer.email : null) ??
    null;
  return {
    orderId,
    paymentId: order?.id ?? event.data?.payment_id ?? object?.id ?? null,
    amountCents: typeof order?.amount === "number" ? order.amount : typeof event.data?.amount === "number" ? event.data.amount : null,
    currency: order?.currency ?? null,
    customerEmail
  };
}

async function markCreemOrderException(db: D1Database, event: CreemWebhookEvent, eventType: string) {
  const parsed = parseCreemCheckoutEvent(event);
  if (!event.id || !parsed.orderId) return;
  const status = eventType === "refund.created" ? "refunded" : "disputed";
  const inserted = await db.prepare("INSERT OR IGNORE INTO payment_events (id, provider, provider_event_id, order_id, event_type, processed_at) VALUES (?, 'creem', ?, ?, ?, CURRENT_TIMESTAMP)")
    .bind(crypto.randomUUID(), event.id, parsed.orderId, eventType)
    .run();
  if ((inserted.meta.changes ?? 0) < 1) return;

  const order = await db.prepare("SELECT id, profile_id, amount_cents, status FROM orders WHERE id = ?").bind(parsed.orderId).first<{ id: string; profile_id: string | null; amount_cents: number; status: string }>();
  if (!order) return;
  const statements = [db.prepare("UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, parsed.orderId)];
  if (order.profile_id && order.status === "paid") {
    statements.push(
      db.prepare("UPDATE social_profiles SET total_bid_cents = max(0, total_bid_cents - ?), bid_reached_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(order.amount_cents, order.profile_id)
    );
  }
  await db.batch(statements);
}

function stringMeta(metadata: Record<string, unknown> | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" ? value : null;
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

function parseProfileInput(value: string): { platform: Platform; username: string; normalizedUsername: string; profileUrl: string } | null {
  const trimmed = value.trim();
  if (trimmed.startsWith("@")) return null;

  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    if (host === "instagram.com" && parts[0]) {
      const username = normalizeUsername(parts[0]);
      return username ? { platform: "instagram", username, normalizedUsername: username, profileUrl: `https://www.instagram.com/${username}/` } : null;
    }
    if (host === "tiktok.com" && parts[0]?.startsWith("@")) {
      const username = normalizeUsername(parts[0].slice(1));
      return username ? { platform: "tiktok", username, normalizedUsername: username, profileUrl: `https://www.tiktok.com/@${username}` } : null;
    }
    if ((host === "x.com" || host === "twitter.com") && parts[0]) {
      const username = normalizeUsername(parts[0]);
      return username ? { platform: "x", username, normalizedUsername: username, profileUrl: `https://x.com/${username}` } : null;
    }
    if ((host === "facebook.com" || host === "fb.com") && parts[0]) {
      const username = normalizeUsername(parts[0]);
      if (!username || ["profile.php", "share", "story.php", "watch", "reel", "photo"].includes(username)) return null;
      return { platform: "facebook", username, normalizedUsername: username, profileUrl: `https://www.facebook.com/${username}` };
    }
    if ((host === "youtube.com" || host === "m.youtube.com") && parts[0]) {
      if (parts[0].startsWith("@")) {
        const username = normalizeUsername(parts[0].slice(1));
        return username ? { platform: "youtube", username, normalizedUsername: username, profileUrl: `https://www.youtube.com/@${username}` } : null;
      }
      if (["channel", "c", "user"].includes(parts[0]) && parts[1]) {
        const username = normalizeUsername(parts[1]);
        return username ? { platform: "youtube", username, normalizedUsername: username, profileUrl: `https://www.youtube.com/${parts[0]}/${username}` } : null;
      }
    }
    if ((host === "threads.net" || host === "threads.com") && parts[0]) {
      const username = normalizeUsername(parts[0].replace(/^@/, ""));
      return username ? { platform: "threads", username, normalizedUsername: username, profileUrl: `https://www.threads.net/@${username}` } : null;
    }
    if (host === "reddit.com" && parts[0] && parts[1] && ["user", "u"].includes(parts[0])) {
      const username = normalizeUsername(parts[1]);
      return username ? { platform: "reddit", username, normalizedUsername: username, profileUrl: `https://www.reddit.com/user/${username}` } : null;
    }
  } catch {
    return null;
  }
  return null;
}

async function fetchPublicProfile(parsed: { platform: Platform; username: string; profileUrl: string }) {
  const seed = Math.abs([...parsed.username].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 7));
  const metadata = await fetchProfileMetadata(parsed);
  return {
    displayName: metadata.displayName ?? displayNameFromUsername(parsed.username),
    bio: metadata.bio ?? `Public ${parsed.platform} profile. Live scraping adapter can fill this from approved host metadata.`,
    avatarUrl: metadata.avatarUrl,
    followersCount: 1200 + (seed % 900000),
    followingCount: 80 + (seed % 1200),
    postsCount: 12 + (seed % 5000),
    isVerified: seed % 5 === 0
  };
}

async function fetchProfileMetadata(parsed: { platform: Platform; username: string; profileUrl: string }): Promise<ProfileMetadata> {
  if (parsed.platform === "tiktok") {
    const oembed = await fetchTikTokOEmbed(parsed.profileUrl);
    if (oembed.displayName || oembed.bio || oembed.avatarUrl) return oembed;
  }
  try {
    const url = new URL(parsed.profileUrl);
    if (url.protocol !== "https:" || !isAllowedProfileHost(parsed.platform, url.hostname)) return {};
    const response = await fetch(url.toString(), {
      headers: {
        "Accept": "text/html,application/xhtml+xml",
        "User-Agent": "OutbidSocialBot/1.0 (+https://outbidsocial.com)"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) return {};
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/html")) return {};
    const html = (await response.text()).slice(0, 120000);
    const title = firstNonEmpty(
      metaContent(html, "property", "og:title"),
      metaContent(html, "name", "twitter:title"),
      titleContent(html)
    );
    const description = firstNonEmpty(
      metaContent(html, "property", "og:description"),
      metaContent(html, "name", "description"),
      metaContent(html, "name", "twitter:description")
    );
    const image = firstNonEmpty(
      metaContent(html, "property", "og:image"),
      metaContent(html, "name", "twitter:image")
    );
    return {
      displayName: cleanDisplayName(parsed.platform, parsed.username, title),
      bio: cleanText(description, 220),
      avatarUrl: sanitizeAvatarUrl(image ?? undefined)
    };
  } catch {
    return {};
  }
}

async function fetchTikTokOEmbed(profileUrl: string): Promise<ProfileMetadata> {
  try {
    const url = `https://www.tiktok.com/oembed?url=${encodeURIComponent(profileUrl)}`;
    const response = await fetch(url, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "OutbidSocialBot/1.0 (+https://outbidsocial.com)"
      },
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) return {};
    const payload = await response.json<{
      author_name?: string;
      title?: string;
      thumbnail_url?: string;
    }>();
    return {
      displayName: cleanText(payload.author_name, 80),
      bio: cleanText(payload.title, 220),
      avatarUrl: sanitizeAvatarUrl(payload.thumbnail_url)
    };
  } catch {
    return {};
  }
}

function isAllowedProfileHost(platform: Platform, hostname: string) {
  const host = hostname.replace(/^www\./, "").toLowerCase();
  const allowed: Record<Platform, string[]> = {
    instagram: ["instagram.com"],
    tiktok: ["tiktok.com"],
    x: ["x.com", "twitter.com"],
    facebook: ["facebook.com", "fb.com"],
    youtube: ["youtube.com", "m.youtube.com"],
    threads: ["threads.net", "threads.com"],
    reddit: ["reddit.com"]
  };
  return allowed[platform].includes(host);
}

function metaContent(html: string, attr: "property" | "name", key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regexes = [
    new RegExp(`<meta[^>]+${attr}=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${escaped}["'][^>]*>`, "i")
  ];
  for (const regex of regexes) {
    const match = html.match(regex);
    if (match?.[1]) return decodeHtml(match[1]);
  }
  return null;
}

function titleContent(html: string) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? decodeHtml(match[1]) : null;
}

function cleanDisplayName(platform: Platform, username: string, title: string | null) {
  const cleaned = cleanText(title, 80);
  if (!cleaned) return null;
  const withoutPlatform = cleaned
    .replace(/\s*\|\s*TikTok.*$/i, "")
    .replace(/\s*•\s*Instagram.*$/i, "")
    .replace(/\s*\|\s*Instagram.*$/i, "")
    .replace(/\s*\/\s*X\s*$/i, "")
    .replace(/\s*\|\s*Facebook.*$/i, "")
    .replace(/\s*-\s*YouTube\s*$/i, "")
    .replace(/\s*\|\s*Reddit.*$/i, "")
    .trim();
  const withoutHandle = withoutPlatform
    .replace(new RegExp(`\\s*\\(@${escapeRegExp(username)}\\).*$`, "i"), "")
    .replace(new RegExp(`\\s*@${escapeRegExp(username)}.*$`, "i"), "")
    .trim();
  const displayName = withoutHandle || withoutPlatform;
  if (!displayName || displayName.toLowerCase() === username.toLowerCase()) return null;
  return platform === "instagram" ? displayName.toUpperCase() : displayName;
}

function displayNameFromUsername(username: string) {
  return username.replace(/[._-]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function firstNonEmpty(...values: Array<string | null | undefined>) {
  return values.find((value) => value && value.trim())?.trim() ?? null;
}

function cleanText(value: string | null | undefined, maxLength: number) {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1).trim()}...` : cleaned;
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeAvatarUrl(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function fallbackAvatar(username: string) {
  const bgs = ["#FCE7F3", "#E0F2FE", "#DCFCE7", "#FEF3C7", "#EDE9FE", "#FFEDD5", "#CCFBF1", "#F1F5F9"];
  const marks = ["C", "D", "P", "B", "F", "R", "K", "T", "L", "G", "M", "P"];
  const seed = Math.abs([...username].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 7));
  return { bg: bgs[seed % bgs.length], emoji: marks[seed % marks.length] };
}

function normalizeUsername(username: string) {
  return username.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9._-]/g, "");
}

function numberEnv(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function sha256(value: string) {
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyPayPalWebhook(env: Bindings, request: Request, rawBody: string) {
  void request;
  void rawBody;
  if (!env.PAYPAL_WEBHOOK_ID) return false;
  return false;
}

async function verifyCreemWebhook(env: Bindings, request: Request, rawBody: string) {
  if (!env.CREEM_WEBHOOK_SECRET) return false;
  const signature = request.headers.get("creem-signature");
  if (!signature) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.CREEM_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const expected = hexToBytes(signature);
  return crypto.subtle.verify("HMAC", key, expected, new TextEncoder().encode(rawBody));
}

async function verifyCreemRedirectSignature(params: Record<string, string | null | undefined>, apiKey: string) {
  const signature = params.signature;
  if (!signature) return false;
  const signedPayload = Object.keys(params)
    .filter((key) => key !== "signature")
    .filter((key) => params[key] !== null && params[key] !== undefined && params[key] !== "" && params[key] !== "null")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(apiKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload));
  return timingSafeEqual(hexToBytes(signature), new Uint8Array(digest));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a[index] ^ b[index];
  }
  return diff === 0;
}

function hexToBytes(hex: string) {
  const clean = hex.replace(/^sha256=/, "");
  return new Uint8Array(clean.match(/.{1,2}/g)?.map((byte) => Number.parseInt(byte, 16)) ?? []);
}

export default app;
