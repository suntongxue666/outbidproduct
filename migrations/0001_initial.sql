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

CREATE TABLE weeks (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(starts_at, ends_at)
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  normalized_url TEXT NOT NULL UNIQUE,
  short_description TEXT NOT NULL,
  full_description TEXT,
  logo_url TEXT,
  logo_r2_key TEXT,
  screenshots_json TEXT NOT NULL DEFAULT '[]',
  product_type TEXT NOT NULL CHECK (product_type IN ('Website', 'Web App', 'Mobile App', 'AI Tool', 'SaaS', 'Developer Tool')),
  category TEXT NOT NULL,
  platforms_json TEXT NOT NULL DEFAULT '[]',
  pricing_model TEXT,
  maker_name TEXT NOT NULL,
  maker_x_handle TEXT,
  contact_email TEXT NOT NULL,
  launch_date TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE listings (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  week_id TEXT NOT NULL REFERENCES weeks(id),
  owner_id TEXT NOT NULL REFERENCES owners(id),
  placement_type TEXT NOT NULL CHECK (placement_type IN ('standard', 'featured')),
  paid_amount INTEGER NOT NULL CHECK (paid_amount > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  rank INTEGER,
  clicks_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'expired', 'failed', 'refunded', 'disputed')),
  starts_at TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(product_id, week_id, placement_type)
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  provider TEXT NOT NULL,
  provider_order_id TEXT,
  provider_customer_id TEXT,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'disputed')),
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(provider, provider_order_id)
);

CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  provider_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE analytics_events (
  id TEXT PRIMARY KEY,
  listing_id TEXT REFERENCES listings(id),
  product_id TEXT REFERENCES products(id),
  week_id TEXT REFERENCES weeks(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  visitor_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_weeks_status_starts ON weeks(status, starts_at DESC);
CREATE INDEX idx_products_category ON products(category, created_at DESC);
CREATE INDEX idx_listings_week_rank ON listings(week_id, status, rank ASC, placement_type DESC, paid_amount DESC, created_at ASC);
CREATE INDEX idx_listings_owner ON listings(owner_id, created_at DESC);
CREATE INDEX idx_payments_listing ON payments(listing_id, status);
CREATE INDEX idx_analytics_listing ON analytics_events(listing_id, event_type, created_at DESC);
