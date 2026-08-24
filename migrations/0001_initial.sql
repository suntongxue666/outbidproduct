CREATE TABLE owners (
  id TEXT PRIMARY KEY,
  email TEXT,
  email_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bid_groups (
  id TEXT PRIMARY KEY,
  group_number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('warming', 'open', 'full', 'archived')),
  member_count INTEGER NOT NULL DEFAULT 0,
  max_members INTEGER NOT NULL DEFAULT 100,
  visible_min_members INTEGER NOT NULL DEFAULT 10,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE social_profiles (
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

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  profile_id TEXT REFERENCES social_profiles(id),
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

CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id),
  event_type TEXT NOT NULL,
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider, provider_event_id)
);

CREATE TABLE recovery_tokens (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE analytics_events (
  id TEXT PRIMARY KEY,
  profile_id TEXT REFERENCES social_profiles(id),
  group_id TEXT REFERENCES bid_groups(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  visitor_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_social_profiles_rank ON social_profiles(group_id, status, total_bid_cents DESC, bid_reached_at ASC, id ASC);
CREATE INDEX idx_social_profiles_owner ON social_profiles(owner_id, created_at DESC);
CREATE INDEX idx_orders_owner ON orders(owner_id, created_at DESC);
CREATE INDEX idx_orders_status ON orders(status, created_at DESC);
