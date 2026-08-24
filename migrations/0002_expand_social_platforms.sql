CREATE TABLE social_profiles_new (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  group_id TEXT NOT NULL REFERENCES bid_groups(id),
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'tiktok', 'x', 'facebook', 'youtube', 'threads', 'reddit')),
  username TEXT NOT NULL,
  normalized_username TEXT NOT NULL,
  display_name TEXT,
  bio TEXT,
  profile_url TEXT NOT NULL,
  avatar_url TEXT,
  avatar_r2_key TEXT,
  fallback_avatar_bg TEXT NOT NULL,
  fallback_avatar_emoji TEXT NOT NULL,
  followers_count INTEGER,
  following_count INTEGER,
  posts_count INTEGER,
  is_verified INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  total_bid_cents INTEGER NOT NULL DEFAULT 0,
  bid_reached_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'refunded', 'disputed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(platform, normalized_username)
);

CREATE TABLE orders_new (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  profile_id TEXT REFERENCES social_profiles_new(id),
  group_id TEXT REFERENCES bid_groups(id),
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  order_type TEXT NOT NULL CHECK (order_type IN ('initial', 'top_up')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded', 'disputed')),
  payment_provider TEXT NOT NULL,
  provider_checkout_id TEXT,
  provider_payment_id TEXT,
  payer_email TEXT,
  profile_draft_json TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE payment_events_new (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  order_id TEXT REFERENCES orders_new(id),
  event_type TEXT NOT NULL,
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider, provider_event_id)
);

CREATE TABLE analytics_events_new (
  id TEXT PRIMARY KEY,
  profile_id TEXT REFERENCES social_profiles_new(id),
  group_id TEXT REFERENCES bid_groups(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  visitor_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO social_profiles_new (
  id, owner_id, group_id, platform, username, normalized_username, display_name, bio, profile_url,
  avatar_url, avatar_r2_key, fallback_avatar_bg, fallback_avatar_emoji, followers_count, following_count,
  posts_count, is_verified, verification_status, total_bid_cents, bid_reached_at, status, created_at, updated_at
)
SELECT
  id, owner_id, group_id, platform, username, normalized_username, display_name, bio, profile_url,
  avatar_url, avatar_r2_key, fallback_avatar_bg, fallback_avatar_emoji, followers_count, following_count,
  posts_count, is_verified, verification_status, total_bid_cents, bid_reached_at, status, created_at, updated_at
FROM social_profiles;

INSERT INTO orders_new (
  id, owner_id, profile_id, group_id, platform, username, order_type, amount_cents, currency, status,
  payment_provider, provider_checkout_id, provider_payment_id, payer_email, profile_draft_json, paid_at, created_at, updated_at
)
SELECT
  id, owner_id, profile_id, group_id, platform, username, order_type, amount_cents, currency, status,
  payment_provider, provider_checkout_id, provider_payment_id, payer_email, profile_draft_json, paid_at, created_at, updated_at
FROM orders;

INSERT INTO payment_events_new (
  id, provider, provider_event_id, order_id, event_type, processed_at, created_at
)
SELECT
  id, provider, provider_event_id, order_id, event_type, processed_at, created_at
FROM payment_events;

INSERT INTO analytics_events_new (
  id, profile_id, group_id, event_type, visitor_hash, created_at
)
SELECT
  id, profile_id, group_id, event_type, visitor_hash, created_at
FROM analytics_events;

DROP TABLE payment_events;
DROP TABLE analytics_events;
DROP TABLE orders;
DROP TABLE social_profiles;

ALTER TABLE social_profiles_new RENAME TO social_profiles;
ALTER TABLE orders_new RENAME TO orders;
ALTER TABLE payment_events_new RENAME TO payment_events;
ALTER TABLE analytics_events_new RENAME TO analytics_events;

CREATE INDEX idx_social_profiles_rank ON social_profiles(group_id, status, total_bid_cents DESC, bid_reached_at ASC, id ASC);
CREATE INDEX idx_social_profiles_owner ON social_profiles(owner_id, created_at DESC);
CREATE INDEX idx_orders_owner ON orders(owner_id, created_at DESC);
CREATE INDEX idx_orders_status ON orders(status, created_at DESC);
