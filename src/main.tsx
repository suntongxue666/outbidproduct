import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ExternalLink,
  Layers3,
  Link2,
  Moon,
  CircleDollarSign,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRound
} from "lucide-react";
import "./styles.css";

type WeekStatus = "open" | "closed" | "archived";
type PlacementType = "standard" | "featured";
type ProductType = "Website" | "Web App" | "Mobile App" | "AI Tool" | "SaaS" | "Developer Tool";

type ProductListing = {
  id: string;
  ownerId: string;
  weekSlug: string;
  productName: string;
  slug: string;
  url: string;
  shortDescription: string;
  fullDescription: string;
  logoUrl?: string;
  screenshots: string[];
  productType: ProductType;
  category: string;
  platforms: string[];
  pricingModel: string;
  makerName: string;
  makerXHandle?: string;
  contactEmail: string;
  launchDate?: string;
  placementType: PlacementType;
  paidAmountCents: number;
  currency: string;
  rank: number;
  paidAt: string;
  clicks: number;
};

type ProductWeek = {
  id: string;
  slug: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: WeekStatus;
  listings: ProductListing[];
};

type ProductDraft = {
  productName: string;
  url: string;
  shortDescription: string;
  fullDescription: string;
  logoUrl: string;
  screenshots: string;
  productType: ProductType;
  category: string;
  platforms: string;
  pricingModel: string;
  makerName: string;
  makerXHandle: string;
  contactEmail: string;
  launchDate: string;
  placementType: PlacementType;
};

type ApiWeekRow = {
  id: string;
  slug: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: WeekStatus;
};

type ApiListingRow = {
  id: string;
  owner_id?: string | null;
  week_slug: string;
  product_name: string;
  product_slug: string;
  product_url: string;
  short_description?: string | null;
  full_description?: string | null;
  logo_url?: string | null;
  screenshots_json?: string | null;
  product_type: ProductType;
  category?: string | null;
  platforms_json?: string | null;
  pricing_model?: string | null;
  maker_name?: string | null;
  maker_x_handle?: string | null;
  contact_email?: string | null;
  launch_date?: string | null;
  placement_type: PlacementType;
  paid_amount: number;
  currency: string;
  rank?: number | null;
  paid_at?: string | null;
  created_at: string;
  clicks?: number | null;
};

const currentOwnerId = getOrSetOwnerId();
const standardListingCents = 1900;
const featuredListingCents = 7900;
const minIncrementCents = 100;

const emptyDraft: ProductDraft = {
  productName: "",
  url: "",
  shortDescription: "",
  fullDescription: "",
  logoUrl: "",
  screenshots: "",
  productType: "Website",
  category: "Website",
  platforms: "Web",
  pricingModel: "Unknown",
  makerName: "Submitted via URL",
  makerXHandle: "",
  contactEmail: "support@outbidproduct.lol",
  launchDate: "",
  placementType: "standard"
};

const seedWeeks: ProductWeek[] = createSeedWeeks();

function App() {
  const [weeks, setWeeks] = useState<ProductWeek[]>(() => loadWeeks());
  const [activeWeekSlug, setActiveWeekSlug] = useState(() => currentWeekSlug());
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  const [claimTargetRank, setClaimTargetRank] = useState(1);
  const [claimAmountCents, setClaimAmountCents] = useState(100);
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [notice, setNotice] = useState("Submit a website or app URL. OutbidProduct will fetch its title, description, and icon for the weekly list.");

  const activeWeek = weeks.find((week) => week.slug === activeWeekSlug) ?? weeks[0];
  const rankedListings = useMemo(() => rankListings(activeWeek.listings), [activeWeek]);
  const myListings = useMemo(
    () => weeks.flatMap((week) => week.listings.map((listing) => ({ week, listing }))).filter(({ listing }) => listing.ownerId === currentOwnerId),
    [weeks]
  );
  const currentWeek = weeks.find((week) => week.slug === currentWeekSlug()) ?? activeWeek;
  const minimumClaimCents = Math.max(100, (rankedListings[0]?.paidAmountCents ?? 0) + minIncrementCents);

  useEffect(() => {
    setClaimAmountCents((current) => Math.max(current, minimumClaimCents));
  }, [minimumClaimCents]);

  useEffect(() => {
    let cancelled = false;
    async function loadRemoteWeeks() {
      try {
        const remote = await fetchRemoteWeeks();
        if (!cancelled && remote.length) {
          setWeeks((current) => mergeRemoteWeeks(current, remote));
        }
      } catch {
        // Local seed data keeps the directory readable while the Worker is unavailable.
      }
    }
    loadRemoteWeeks();
    const timer = window.setInterval(loadRemoteWeeks, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  function updateDraft<K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmitProduct() {
    const parsedUrl = parseProductUrl(draft.url);
    if (!parsedUrl) {
      setNotice("Please enter a valid public product or app URL.");
      return;
    }
    setNotice("Submitting your product to this week's directory...");
    try {
      const response = await fetch("/api/listings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: parsedUrl.toString(),
          amountCents: claimAmountCents,
          placementType: draft.placementType,
          weekSlug: currentWeek.slug
        })
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; checkoutUrl?: string };
      if (!response.ok) {
        setNotice(typeof payload.error === "string" ? payload.error : "Submission failed. Please try again.");
        return;
      }
      if (payload.checkoutUrl) {
        window.location.href = payload.checkoutUrl;
        return;
      }
      setNotice("Submission received. Your listing will appear after payment confirms.");
    } catch {
      setNotice("Network error while submitting. Please try again.");
    }
  }

  async function addLocalDemoListing() {
    const parsedUrl = parseProductUrl(draft.url);
    if (!parsedUrl) {
      setNotice("Please enter a valid public product or app URL.");
      return;
    }
    await addListingFromUrl(parsedUrl, "Local preview listing added from URL metadata.");
  }

  async function addListingFromUrl(parsedUrl: URL, successMessage: string) {
    const preview = await previewProductUrl(parsedUrl);
    const listing = draftToListing({ ...draft, ...preview }, parsedUrl.toString(), currentWeek.slug, claimAmountCents);
    const existingListing = currentWeek.listings.find((item) => normalizeProductUrl(item.url) === normalizeProductUrl(parsedUrl.toString()));
    setWeeks((current) => {
      const updated = current.map((week) => {
        if (week.slug !== currentWeek.slug) return week;
        if (!existingListing) return { ...week, listings: rankListings([listing, ...week.listings]) };
        return {
          ...week,
          listings: rankListings(week.listings.map((item) => (
            item.id === existingListing.id
              ? {
                  ...item,
                  productName: listing.productName,
                  slug: listing.slug,
                  shortDescription: listing.shortDescription,
                  fullDescription: listing.fullDescription,
                  logoUrl: listing.logoUrl,
                  paidAmountCents: listing.paidAmountCents,
                  paidAt: new Date().toISOString()
                }
              : item
          )))
        };
      });
      persistWeeks(updated);
      return updated;
    });
    setDraft(emptyDraft);
    setActiveWeekSlug(currentWeek.slug);
    setSelectedListingId(existingListing?.id ?? listing.id);
    setClaimTargetRank(1);
    setClaimAmountCents(Math.max(100, claimAmountCents + minIncrementCents));
    setNotice(successMessage);
  }

  function moveWeek(direction: -1 | 1) {
    const index = weeks.findIndex((week) => week.slug === activeWeek.slug);
    const next = weeks[(index + direction + weeks.length) % weeks.length];
    setActiveWeekSlug(next.slug);
  }

  if (window.location.pathname === "/payment/success" || window.location.pathname === "/payment/cancel") {
    return (
      <main>
        <SiteHeader />
        <PaymentReturnPage kind={window.location.pathname.endsWith("/cancel") ? "cancel" : "success"} />
        <SiteFooter />
      </main>
    );
  }

  const staticPage = getStaticPage(window.location.pathname);
  if (staticPage) {
    return (
      <main>
        <SiteHeader />
        <StaticPage page={staticPage} />
        <SiteFooter />
      </main>
    );
  }

  return (
    <main>
      <SiteHeader />

      <section className="hero" id="submit">
        <div className="live-pill">
          <span className="online-dot" />
          <strong>{weekDisplayLabel(weeks, currentWeek)}</strong>
          <span>{formatDateRange(currentWeek.startsAt, currentWeek.endsAt)}</span>
          <span>{timeUntil(currentWeek.endsAt)} remaining</span>
        </div>

        <div className="claim-title">
          Claim #{claimTargetRank} in {weekDisplayLabel(weeks, currentWeek)} for
          <span className="amount-control">
            <button className="amount-step" onClick={() => setClaimAmountCents((current) => Math.max(100, current - minIncrementCents))} aria-label="Decrease price">-</button>
            <strong>{formatMoney(claimAmountCents)}</strong>
            <button className="amount-step" onClick={() => setClaimAmountCents((current) => current + minIncrementCents)} aria-label="Increase price">+</button>
          </span>
        </div>

        <p className="hero-text compact">
          <strong>New spots start at $1.</strong> <strong>Rank resets every Wednesday UTC.</strong>
        </p>

        <section className="claim-box" aria-label="Submit product URL">
          <div className="claim-input">
            <Link2 size={22} />
            <input value={draft.url} onChange={(event) => updateDraft("url", event.target.value)} placeholder="Your product or app URL" />
          </div>
          <button className={`outbid-action ${draft.url.trim() ? "is-ready" : ""}`} onClick={handleSubmitProduct} type="button">
            <CircleDollarSign size={20} />
            Outbid
          </button>
        </section>

      </section>

      <section className="notice" role="status">
        <ShieldCheck size={18} />
        <span>{notice}</span>
      </section>

      <section className="directory" id="directory">
        <div className="directory-head">
          <div>
            <p>Leaderboard</p>
            <h2>{weekDisplayLabel(weeks, activeWeek)}</h2>
            <span className="week-range">{formatDateRange(activeWeek.startsAt, activeWeek.endsAt)} · {activeWeek.status === "open" ? "Open until Wednesday UTC" : "Historical archive"}</span>
          </div>
          <div className="week-controls">
            <button className="icon-button" onClick={() => moveWeek(-1)} aria-label="Previous week"><ArrowLeft size={18} /></button>
            <div className="week-tabs" aria-label="Week switcher">
              {weeks.map((week) => (
                <button className={week.slug === activeWeek.slug ? "active" : ""} key={week.slug} onClick={() => setActiveWeekSlug(week.slug)}>
                  {weekDisplayLabel(weeks, week)}
                </button>
              ))}
            </div>
            <button className="icon-button" onClick={() => moveWeek(1)} aria-label="Next week"><ArrowRight size={18} /></button>
          </div>
        </div>

        <div className="rank-list">
          {rankedListings.map((listing, index) => (
            <ProductRow
              key={listing.id}
              listing={{ ...listing, rank: index + 1 }}
              isSelected={selectedListingId === listing.id}
              onVisit={() => recordProductClick(listing)}
              onUpgrade={() => {
                setDraft((current) => ({ ...current, url: listing.url }));
                setClaimTargetRank(1);
                setClaimAmountCents(listing.paidAmountCents + minIncrementCents);
                setSelectedListingId(listing.id);
                document.querySelector("#submit")?.scrollIntoView({ behavior: "smooth" });
              }}
            />
          ))}
        </div>
      </section>

      <section className="info-section" id="rules">
        <div className="section-title">
          <div>
            <p>Rules</p>
            <h2>Clear Weekly Placement</h2>
          </div>
          <CalendarDays size={24} />
        </div>
        <div className="rule-grid">
          <article>
            <strong>URL Listing</strong>
            <span>Submit a public website, product page, app page, service, tool, or online business URL. OutbidProduct displays the fetched title, description, icon, and link.</span>
          </article>
          <article>
            <strong>Ranking</strong>
            <span>Rank is based on what was spent in the current Week. Equal amounts are ordered by the time the amount was recorded.</span>
          </article>
          <article>
            <strong>Weekly Cycle</strong>
            <span>Each week starts on Wednesday at 00:00 UTC and ends the next Wednesday at 00:00 UTC. A new week requires a fresh submission or renewal and does not inherit ranking.</span>
          </article>
        </div>
      </section>

      <section className="info-section" id="about">
        <div className="section-title">
          <div>
            <p>About</p>
            <h2>Built for Product Discovery</h2>
          </div>
          <Sparkles size={24} />
        </div>
        <p className="about-copy">
          OutbidProduct is a weekly internet product directory for developers, founders, and makers. It supports websites, web apps, mobile apps, AI tools, SaaS products, and developer tools.
        </p>
      </section>

      <section className="my-listings" id="mine">
        <div className="section-title">
          <div>
            <p>Maker console</p>
            <h2>My listings</h2>
          </div>
          <UserRound size={24} />
        </div>
        {myListings.length === 0 ? (
          <div className="empty-state">
            <Layers3 size={24} />
            <span>Your submitted products will appear here for placement checks and renewal planning.</span>
          </div>
        ) : (
          <div className="mine-grid">
            {myListings.map(({ week, listing }) => (
              <article className="mine-card" key={listing.id}>
                <ProductLogo listing={listing} />
                <div>
                  <strong>{listing.productName}</strong>
                  <span>{weekDisplayLabel(weeks, week)} · Rank #{listing.rank}</span>
                </div>
                <b>{placementLabel(listing.placementType)}</b>
              </article>
            ))}
          </div>
        )}
      </section>

      <SiteFooter />
    </main>
  );

  function recordProductClick(listing: ProductListing) {
    setWeeks((current) => {
      const updated = current.map((week) => ({
        ...week,
        listings: week.listings.map((item) => (item.id === listing.id ? { ...item, clicks: item.clicks + 1 } : item))
      }));
      persistWeeks(updated);
      return updated;
    });

    if (listing.ownerId === "seed" || listing.id.startsWith("local-")) return;
    const body = JSON.stringify({ source: "directory" });
    const url = `/api/listings/${listing.id}/click`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      return;
    }
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }
}

function ProductRow({ listing, isSelected, onVisit, onUpgrade }: { listing: ProductListing; isSelected: boolean; onVisit: () => void; onUpgrade: () => void }) {
  return (
    <article className={`product-row rank-${listing.rank} ${isSelected ? "is-selected" : ""}`}>
      <a className="product-click-target" href={listing.url} target="_blank" rel="noreferrer" onClick={onVisit} aria-label={`Open ${listing.productName}`}>
        <div className="rank">#{listing.rank}</div>
        <ProductLogo listing={listing} />
        <div className="product-main">
          <div className="name-line">
            <strong>{listing.productName}</strong>
            {listing.placementType === "featured" && <span className="featured-badge">Featured</span>}
          </div>
          <p>{listing.shortDescription}</p>
          <div className="product-meta">
            <span>{relativeAddedTime(listing.paidAt)}</span>
            <strong>{listing.clicks.toLocaleString()} clicks</strong>
          </div>
        </div>
      </a>
      <div className="placement-stack">
        <strong className="listing-price">{formatMoney(listing.paidAmountCents)}</strong>
        <button className="claim-tile" onClick={onUpgrade} aria-label={`Upgrade ${listing.productName}`}>
          <Sparkles size={20} />
          <span>Claim</span>
        </button>
        <a href={listing.url} target="_blank" rel="noreferrer" onClick={onVisit} aria-label={`Open ${listing.productName}`}><ExternalLink size={16} /></a>
      </div>
    </article>
  );
}

function ProductLogo({ listing }: { listing: Pick<ProductListing, "productName" | "logoUrl"> }) {
  if (listing.logoUrl) return <img className="logo" src={listing.logoUrl} alt="" />;
  return <div className="logo fallback">{firstLetter(listing.productName)}</div>;
}

function SiteHeader() {
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem("outbidproduct-theme") === "dark" ? "dark" : "light"));

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("outbidproduct-theme", theme);
  }, [theme]);

  return (
    <header className="topbar">
      <a className="brand" href="/">
        <BrandMark />
        <span>OutbidProduct</span>
      </a>
      <nav>
        <a href="/#directory">Leaderboard</a>
        <a href="/rules">Rules</a>
        <a href="/about">About</a>
        <a href="/#mine">My</a>
        <button className="theme-button" onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))} aria-label="Toggle theme">
          {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </nav>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-brand">
        <a className="brand" href="/">
          <BrandMark />
          <span>OutbidProduct</span>
        </a>
        <p>Weekly product listings for websites, apps, SaaS, AI tools, and developer tools.</p>
      </div>
      <div className="footer-col">
        <strong>Explore</strong>
        <a href="/">Home</a>
        <a href="/#directory">Leaderboard</a>
        <a href="/rules">Rules</a>
        <a href="/about">About</a>
        <a href="/sitemap.xml">Sitemap</a>
      </div>
      <div className="footer-col">
        <strong>Contact</strong>
        <a href="mailto:support@outbidproduct.lol">support@outbidproduct.lol</a>
      </div>
      <div className="footer-col">
        <strong>Legal</strong>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/refund">Refund Policy</a>
      </div>
      <div className="footer-bottom">© 2026 OutbidProduct. All rights reserved.</div>
    </footer>
  );
}

function BrandMark() {
  return (
    <span className="brand-mark">
      <img src="/favicon.svg" alt="" />
    </span>
  );
}

function PaymentReturnPage({ kind }: { kind: "success" | "cancel" }) {
  const params = new URLSearchParams(window.location.search);
  const requestId = params.get("request_id") ?? firstUuid(params.getAll("order_id")) ?? params.get("order_id");
  const checkoutId = params.get("checkout_id");
  const [status, setStatus] = useState<"loading" | "paid" | "pending" | "failed" | "missing">("loading");

  useEffect(() => {
    if (kind === "cancel") {
      setStatus("failed");
      return;
    }
    if (!requestId) {
      setStatus("missing");
      return;
    }
    let cancelled = false;
    async function checkOrder() {
      try {
        const response = await fetch(`/api/payments/${requestId}/status`);
        if (!response.ok) throw new Error("Payment status unavailable");
        const payload = (await response.json()) as { status?: string };
        if (!cancelled) setStatus(payload.status === "paid" ? "paid" : payload.status === "failed" ? "failed" : "pending");
      } catch {
        if (!cancelled) setStatus("pending");
      }
    }
    checkOrder();
    const timer = window.setInterval(checkOrder, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [kind, requestId]);

  const title =
    kind === "cancel"
      ? "Payment canceled"
      : status === "paid"
        ? "Payment confirmed"
        : status === "failed"
          ? "Payment needs review"
          : "Payment is being verified";
  const body =
    kind === "cancel"
      ? "Your checkout was canceled. No product placement will be activated."
      : status === "paid"
        ? "Creem confirmed the signed payment webhook. Your weekly product listing is now active."
        : status === "missing"
          ? "The checkout returned without a recognizable request id. Please contact support with your Creem checkout id."
          : "OutbidProduct is waiting for the signed Creem webhook. The success page alone does not activate listing rights.";

  return (
    <section className="payment-page">
      <p>Checkout</p>
      <h1>{title}</h1>
      <div className="payment-panel">
        <ShieldCheck size={24} />
        <div>
          <strong>{body}</strong>
          <span>{requestId ? `Request ID: ${requestId}` : "Request ID unavailable"}</span>
          {checkoutId && <span>Checkout ID: {checkoutId}</span>}
        </div>
      </div>
      <div className="payment-actions">
        <a className="primary-action" href="/">Back to directory</a>
        <a className="icon-button" href="/#mine" aria-label="My listings"><UserRound size={18} /></a>
      </div>
    </section>
  );
}

type StaticPageContent = {
  eyebrow: string;
  title: string;
  intro: string;
  sections: Array<{ title: string; body: string[] }>;
};

function StaticPage({ page }: { page: StaticPageContent }) {
  return (
    <section className="legal-page">
      <p>{page.eyebrow}</p>
      <h1>{page.title}</h1>
      <div className="legal-intro">{page.intro}</div>
      <div className="legal-sections">
        {page.sections.map((section) => (
          <article key={section.title}>
            <h2>{section.title}</h2>
            {section.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </article>
        ))}
      </div>
    </section>
  );
}

function getStaticPage(pathname: string): StaticPageContent | null {
  const disclaimer = "Payments cover product listing and placement only. We do not guarantee clicks, traffic, downloads, sales, or conversions.";
  const pages: Record<string, StaticPageContent> = {
    "/rules": {
      eyebrow: "Rules",
      title: "Weekly Listing Rules",
      intro: "OutbidProduct is a weekly directory for companies, teams, creators, and individuals with a public website, product page, or app store page.",
      sections: [
        { title: "What Can Be Listed", body: ["You can submit a public website, landing page, web app, mobile app store page, AI tool, SaaS product, developer tool, ecommerce page, service page, or other internet product page with a reachable URL.", "The submission flow only needs a URL. OutbidProduct fetches the page title, description, and favicon; app store pages can use the app icon, app name, and subtitle or description when available."] },
        { title: "Weekly Cycle", body: ["Each listing belongs to one Week. A Week starts Wednesday at 00:00 UTC and ends the next Wednesday at 00:00 UTC, shown publicly as Wednesday through Tuesday.", "When a Week ends, active listings expire and the Week remains available as a historical archive. New Weeks do not inherit prior ranking."] },
        { title: "Ranking", body: ["Products rank by the amount paid within that Week. If two products have the same amount, the product that reached that amount first ranks higher.", "Clicking Claim selects a product and sets the next suggested amount to that product's current amount plus $1."] },
        { title: "Payment Amount", body: ["New listings start at $1. The amount shown before checkout is sent to Creem as the checkout amount for the same weekly listing product.", "The Creem product base price may be $1, but the final checkout amount can be higher when the user chooses or claims a higher weekly placement amount."] },
        { title: "Listing Rights", body: ["Every approved payment receives public leaderboard placement for the current Week with its name, description, icon, and website or app link.", disclaimer] },
        { title: "Moderation", body: ["We may refuse, pause, or remove inaccessible URLs, malware, scams, impersonation, adult content, illegal content, misleading claims, or pages that do not represent a real website, app, business, product, or service."] }
      ]
    },
    "/pricing": {
      eyebrow: "Rules",
      title: "Weekly Listing Rules",
      intro: "OutbidProduct is a weekly directory for companies, teams, creators, and individuals with a public website, product page, or app store page.",
      sections: [
        { title: "What Can Be Listed", body: ["Submit a reachable website, product page, business page, service page, web app, AI tool, SaaS product, developer tool, or App Store / Google Play page."] },
        { title: "Ranking", body: ["Products rank by the amount paid within the current Week. Equal amounts rank by the time payment is successfully recorded."] },
        { title: "Weekly Expiration", body: ["Listings run until the next Wednesday at 00:00 UTC. New weeks require a new submission or renewal and do not inherit prior ranking.", disclaimer] }
      ]
    },
    "/faq": {
      eyebrow: "Rules",
      title: "Weekly Listing Rules",
      intro: "OutbidProduct is a weekly directory for companies, teams, creators, and individuals with a public website, product page, or app store page.",
      sections: [
        { title: "What can I submit?", body: ["Any company or individual can submit a public URL for a website, product, app, service, tool, or app store page."] },
        { title: "How are products sorted?", body: ["Products rank by weekly paid amount, then by the time the amount was recorded."] },
        { title: "What does payment include?", body: ["Payment covers the weekly listing and placement amount shown on the site before checkout.", disclaimer] },
        { title: "Does my placement renew automatically?", body: ["No. Each payment counts for one Week, ending Wednesday at 00:00 UTC."] }
      ]
    },
    "/about": {
      eyebrow: "About",
      title: "Built for Internet Product Discovery",
      intro: "OutbidProduct is for anyone with a public website, product page, app store page, web app, SaaS product, service, or online business they want listed for the current Week.",
      sections: [
        { title: "Who It Is For", body: ["Companies, agencies, startups, creators, app publishers, SaaS teams, ecommerce operators, local businesses, and individuals can submit a public URL if the page represents a real website, app, product, service, or online business."] },
        { title: "URL-First Submission", body: ["The product experience starts with one URL. For websites, OutbidProduct reads the page title, meta description, and favicon. For App Store and Google Play URLs, it can use the app name, icon, subtitle, and description when available."] },
        { title: "Weekly Model", body: ["Each Week begins on Wednesday at 00:00 UTC and ends the next Wednesday at 00:00 UTC. Listings are valid only for that Week, then the Week is archived for browsing."] },
        { title: "Clear Boundaries", body: ["The site sells listing and placement rights only. It does not sell clicks, downloads, traffic, sales, leads, or conversion outcomes."] },
        { title: "Contact", body: ["Questions, abuse reports, listing support, and refund requests: support@outbidproduct.lol"] }
      ]
    },
    "/terms": {
      eyebrow: "Legal",
      title: "Terms of Service",
      intro: "Last updated: August 26, 2026. By accessing or using OutbidProduct, you agree to these Terms.",
      sections: [
        { title: "Service", body: ["OutbidProduct provides weekly listing and placement rights for public websites, app pages, product pages, services, tools, and online businesses. The service is available to companies, organizations, teams, creators, and individuals.", "We may review, approve, reject, pause, or remove submissions that violate these Terms or applicable law."] },
        { title: "Listings and Placement", body: ["A listing runs until the end of the current Week shown before checkout. Each Week starts Wednesday at 00:00 UTC and ends the next Wednesday at 00:00 UTC.", "Rankings are based on the amount paid within the Week and successful payment time. Every approved paid submission must receive the listing rights described at checkout."] },
        { title: "Payment Amount", body: ["OutbidProduct may use a single Creem product for weekly listings. The Creem product's base price can be $1, while the actual checkout amount is the amount selected on OutbidProduct and sent to Creem for that checkout.", "New spots start at $1. Clicking Claim suggests the selected product's current amount plus $1. You must review the displayed amount and current Week end time before paying."] },
        { title: "Payments", body: ["The payment success page is informational only. Final listing activation depends on signed provider webhook verification and idempotent server processing.", "If a payment amount reported by the provider does not match the amount created by OutbidProduct for that checkout, the listing may be marked failed for review.", disclaimer] },
        { title: "User Responsibilities", body: ["You are responsible for the URL and any product, app, business, service, image, or maker information you submit. Do not submit malware, scams, illegal content, impersonation, misleading claims, adult content, private pages, inaccessible URLs, or pages that do not represent a real website, app, product, service, or online business.", "Submitting a URL does not prove ownership of the underlying website, product, business, or app. We may request clarification or remove a listing when ownership, safety, legality, or authenticity is in question."] },
        { title: "Limitations", body: ["The service is provided as is. To the maximum extent permitted by law, OutbidProduct is not liable for indirect, incidental, consequential, or lost-profit damages."] },
        { title: "Contact", body: ["For questions about these Terms, contact support@outbidproduct.lol."] }
      ]
    },
    "/privacy": {
      eyebrow: "Legal",
      title: "Privacy Policy",
      intro: "Last updated: August 26, 2026. This policy explains what OutbidProduct collects and how we use it.",
      sections: [
        { title: "Information We Collect", body: ["We create an anonymous owner ID and session cookie so you can manage listings from the same browser.", "When you submit a product, we store product name, URL, descriptions, logo, screenshots, product type, category, platforms, pricing model, maker name, optional Maker X handle, contact email, launch date, listing status, payment records, and webhook event IDs."] },
        { title: "How We Use Information", body: ["We use information to preview products, create listings, process payments, update weekly placement, prevent duplicate submissions, send confirmations, measure activity, and handle support."] },
        { title: "Sharing", body: ["We do not sell personal information. We share data only with service providers needed to operate the product, such as Cloudflare, Creem, email providers, OAuth providers, and legal or safety reviewers where required.", "Active and historical listings are public. Product details, placement, week, and website links may be visible to visitors."] },
        { title: "Security and Retention", body: ["We use reasonable technical measures such as secure cookies, hashed session tokens, server-side validation, provider signature verification, idempotent event handling, and database access controls.", "We retain listing, payment, event, and support records for audit, abuse handling, accounting, and legal compliance."] },
        { title: "Your Choices", body: ["You can request help with listing management, access, correction, or deletion by contacting support@outbidproduct.lol. Some payment and audit records may need to be retained."] }
      ]
    },
    "/refund": {
      eyebrow: "Legal",
      title: "Refund Policy",
      intro: "Last updated: August 26, 2026. OutbidProduct sells weekly product listing and placement rights.",
      sections: [
        { title: "Delivered Rights", body: ["A payment covers the specific listing amount and placement rights shown before checkout through the end of the current week.", disclaimer] },
        { title: "Eligible Refunds", body: ["You may request a refund if we cannot provide the purchased listing or placement right, if a duplicate payment is confirmed, or if a technical error prevents activation after a verified successful payment."] },
        { title: "Ineligible Refunds", body: ["Refunds are generally not provided because a listing receives fewer visits than expected, because you change your mind after placement is delivered, or because the current week is close to ending and the remaining time was shown before checkout."] },
        { title: "How to Request", body: ["Contact support@outbidproduct.lol with your product name, payment email, checkout ID, and request ID. Approved refunds may remove or downgrade the related listing."] }
      ]
    }
  };
  return pages[pathname] ?? null;
}

function createSeedWeeks(): ProductWeek[] {
  const current = currentWeekRange();
  const previousStart = new Date(current.startsAt);
  previousStart.setUTCDate(previousStart.getUTCDate() - 7);
  const previousEnd = new Date(current.endsAt);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 7);
  return [
    {
      id: "current",
      slug: currentWeekSlug(current.startsAt),
      title: "Current Week",
      startsAt: current.startsAt.toISOString(),
      endsAt: current.endsAt.toISOString(),
      status: "open",
      listings: [
        seedListing("p1", "BoltKit", "https://boltkit.dev", "Composable auth, billing, and onboarding primitives for early-stage SaaS teams.", "Developer Tool", "Developer Tools", "featured", 100, current.startsAt, 1),
        seedListing("p2", "PromptLayer Studio", "https://promptlayer.com", "A collaborative workspace for testing, versioning, and reviewing AI prompts before release.", "AI Tool", "AI", "featured", 100, current.startsAt, 2),
        seedListing("p3", "Shipboard", "https://shipboard.app", "A launch calendar and changelog hub for small product teams shipping in public.", "SaaS", "Productivity", "standard", 100, current.startsAt, 3)
      ]
    },
    {
      id: "previous",
      slug: currentWeekSlug(previousStart),
      title: `Week of ${formatShortDate(previousStart)}`,
      startsAt: previousStart.toISOString(),
      endsAt: previousEnd.toISOString(),
      status: "archived",
      listings: [
        seedListing("p4", "Docsight", "https://docsight.dev", "Search analytics for developer documentation teams.", "Web App", "Developer Tools", "featured", 100, previousStart, 1),
        seedListing("p5", "TinyCRM", "https://tinycrm.example", "A focused CRM for solo consultants and boutique agencies.", "SaaS", "Productivity", "standard", 100, previousStart, 2)
      ]
    }
  ];
}

function seedListing(id: string, name: string, url: string, shortDescription: string, productType: ProductType, category: string, placementType: PlacementType, paidAmountCents: number, startsAt: Date, rank: number): ProductListing {
  const host = new URL(url).hostname;
  const paidAt = new Date(startsAt);
  paidAt.setUTCHours(13 + rank, 10 + rank, 0, 0);
  return {
    id,
    ownerId: "seed",
    weekSlug: currentWeekSlug(startsAt),
    productName: name,
    slug: slugify(name),
    url,
    shortDescription,
    fullDescription: shortDescription,
    logoUrl: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`,
    screenshots: [],
    productType,
    category,
    platforms: ["Web"],
    pricingModel: rank % 2 === 0 ? "Subscription" : "Freemium",
    makerName: "OutbidProduct demo",
    makerXHandle: "",
    contactEmail: "support@outbidproduct.lol",
    placementType,
    paidAmountCents,
    currency: "USD",
    rank,
    paidAt: paidAt.toISOString(),
    clicks: 0
  };
}

function draftToListing(draft: ProductDraft, productUrl: string, weekSlug: string, paidAmountCents: number): ProductListing {
  return {
    id: `local-${crypto.randomUUID()}`,
    ownerId: currentOwnerId,
    weekSlug,
    productName: draft.productName.trim(),
    slug: slugify(draft.productName),
    url: productUrl,
    shortDescription: draft.shortDescription.trim(),
    fullDescription: draft.fullDescription.trim(),
    logoUrl: sanitizeImageUrl(draft.logoUrl),
    screenshots: splitCsv(draft.screenshots),
    productType: draft.productType,
    category: draft.category,
    platforms: splitCsv(draft.platforms),
    pricingModel: draft.pricingModel,
    makerName: draft.makerName.trim(),
    makerXHandle: draft.makerXHandle.trim(),
    contactEmail: draft.contactEmail.trim(),
    launchDate: draft.launchDate || undefined,
    placementType: draft.placementType,
    paidAmountCents,
    currency: "USD",
    rank: 999,
    paidAt: new Date().toISOString(),
    clicks: 0
  };
}

function loadWeeks(): ProductWeek[] {
  const stored = localStorage.getItem("outbidproduct-weeks-v1");
  if (stored) {
    try {
      const weeks = normalizeStoredWeeks(JSON.parse(stored) as ProductWeek[]);
      persistWeeks(weeks);
      return weeks;
    } catch {
      localStorage.removeItem("outbidproduct-weeks-v1");
    }
  }
  persistWeeks(seedWeeks);
  return seedWeeks;
}

function normalizeStoredWeeks(storedWeeks: ProductWeek[]) {
  const currentSlug = currentWeekSlug();
  const freshWeeks = createSeedWeeks();
  const current = freshWeeks[0];
  const hasCurrentWednesdayWeek = storedWeeks.some((week) => week.slug === currentSlug && week.startsAt === current.startsAt && week.endsAt === current.endsAt);
  const weeks = hasCurrentWednesdayWeek ? storedWeeks : [current, ...storedWeeks.filter((week) => week.slug !== currentSlug)];
  return weeks
    .map((week) => ({
      ...week,
      status: week.slug === currentSlug ? "open" as WeekStatus : week.status === "open" ? "archived" as WeekStatus : week.status,
      listings: rankListings(week.listings ?? [])
    }))
    .sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());
}

function persistWeeks(weeks: ProductWeek[]) {
  localStorage.setItem("outbidproduct-weeks-v1", JSON.stringify(weeks));
}

async function fetchRemoteWeeks() {
  const weeksResponse = await fetch("/api/weeks");
  if (!weeksResponse.ok) return [];
  const weeksPayload = (await weeksResponse.json()) as { weeks?: ApiWeekRow[] };
  const remoteWeeks = await Promise.all(
    (weeksPayload.weeks ?? []).map(async (week) => {
      const response = await fetch(`/api/weeks/${week.slug}`);
      if (!response.ok) return null;
      const payload = (await response.json()) as { week: ApiWeekRow; listings?: ApiListingRow[] };
      return {
        id: payload.week.id,
        slug: payload.week.slug,
        title: payload.week.title,
        startsAt: payload.week.starts_at,
        endsAt: payload.week.ends_at,
        status: payload.week.status,
        listings: (payload.listings ?? []).map(mapApiListing)
      } satisfies ProductWeek;
    })
  );
  return remoteWeeks.filter((week): week is ProductWeek => Boolean(week));
}

function mergeRemoteWeeks(current: ProductWeek[], remote: ProductWeek[]) {
  const bySlug = new Map(current.map((week) => [week.slug, week]));
  for (const week of remote) {
    const local = bySlug.get(week.slug);
    const localDrafts = (local?.listings ?? []).filter((listing) => listing.id.startsWith("local-"));
    bySlug.set(week.slug, { ...week, listings: rankListings([...week.listings, ...localDrafts]) });
  }
  return [...bySlug.values()].sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime());
}

function mapApiListing(row: ApiListingRow): ProductListing {
  return {
    id: row.id,
    ownerId: row.owner_id ?? "remote",
    weekSlug: row.week_slug,
    productName: row.product_name,
    slug: row.product_slug,
    url: row.product_url,
    shortDescription: row.short_description ?? "",
    fullDescription: row.full_description ?? row.short_description ?? "",
    logoUrl: row.logo_url ?? undefined,
    screenshots: parseJsonList(row.screenshots_json),
    productType: row.product_type,
    category: row.category ?? "Developer Tools",
    platforms: parseJsonList(row.platforms_json),
    pricingModel: row.pricing_model ?? "Freemium",
    makerName: row.maker_name ?? "Maker",
    makerXHandle: row.maker_x_handle ?? undefined,
    contactEmail: row.contact_email ?? "",
    launchDate: row.launch_date ?? undefined,
    placementType: row.placement_type,
    paidAmountCents: row.paid_amount,
    currency: row.currency,
    rank: row.rank ?? 999,
    paidAt: row.paid_at ?? row.created_at,
    clicks: row.clicks ?? 0
  };
}

function rankListings(listings: ProductListing[]) {
  const placementScore: Record<PlacementType, number> = { featured: 2, standard: 1 };
  return [...listings]
    .sort((a, b) => placementScore[b.placementType] - placementScore[a.placementType] || b.paidAmountCents - a.paidAmountCents || new Date(a.paidAt).getTime() - new Date(b.paidAt).getTime() || a.id.localeCompare(b.id))
    .map((listing, index) => ({ ...listing, rank: index + 1 }));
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

function currentWeekSlug(anchor = new Date()) {
  const { startsAt } = currentWeekRange(anchor);
  return `week-${startsAt.toISOString().slice(0, 10)}`;
}

function parseProductUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
}

async function previewProductUrl(url: URL): Promise<Partial<ProductDraft>> {
  try {
    const response = await fetch("/api/products/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.toString() })
    });
    if (response.ok) {
      const payload = (await response.json()) as { title?: string; description?: string; logoUrl?: string; productType?: ProductType; category?: string; platforms?: string[] };
      return {
        productName: payload.title || readableNameFromUrl(url),
        shortDescription: payload.description || "",
        fullDescription: payload.description || "",
        logoUrl: payload.logoUrl || faviconUrl(url),
        productType: payload.productType ?? inferProductType(url),
        category: payload.category ?? (inferProductType(url) === "Mobile App" ? "Mobile Apps" : "Website"),
        platforms: (payload.platforms?.length ? payload.platforms : inferProductType(url) === "Mobile App" ? ["iOS", "Android"] : ["Web"]).join(", ")
      };
    }
  } catch {
    // Fall back to deterministic URL-derived metadata.
  }
  const name = readableNameFromUrl(url);
  return {
    productName: name,
    shortDescription: "",
    fullDescription: "",
    logoUrl: faviconUrl(url),
    productType: inferProductType(url),
    category: inferProductType(url) === "Mobile App" ? "Mobile Apps" : "Website",
    platforms: inferProductType(url) === "Mobile App" ? "iOS, Android" : "Web"
  };
}

function inferProductType(url: URL): ProductType {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return host === "apps.apple.com" || host === "play.google.com" ? "Mobile App" : "Website";
}

function readableNameFromUrl(url: URL) {
  const host = url.hostname.replace(/^www\./, "");
  return host.split(".")[0].replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function faviconUrl(url: URL) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=128`;
}

function splitCsv(value: string) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function parseJsonList(value?: string | null) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function sanitizeImageUrl(value: string) {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || `product-${Date.now()}`;
}

function normalizeProductUrl(value: string) {
  try {
    const url = new URL(value);
    url.hash = "";
    url.searchParams.sort();
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return value.trim().replace(/\/$/, "").toLowerCase();
  }
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function getOrSetOwnerId() {
  const existing = localStorage.getItem("outbidproduct-owner");
  if (existing && /^10\d{6}$/.test(existing)) return existing;
  const owner = `10${Math.floor(Math.random() * 1_000_000).toString().padStart(6, "0")}`;
  localStorage.setItem("outbidproduct-owner", owner);
  return owner;
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

function formatDateRange(start: string | Date, end: string | Date) {
  const formatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });
  const inclusiveEnd = new Date(end);
  inclusiveEnd.setUTCDate(inclusiveEnd.getUTCDate() - 1);
  return `${formatter.format(new Date(start))} - ${formatter.format(inclusiveEnd)}`;
}

function formatShortDate(date: Date) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", timeZone: "UTC" }).format(date);
}

function timeUntil(value: string) {
  const ms = new Date(value).getTime() - Date.now();
  if (ms <= 0) return "ended";
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  if (days > 0) return `${days}d ${hours}h`;
  return `${Math.max(1, hours)}h`;
}

function relativeAddedTime(value: string) {
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  const time = date.getTime();
  if (!Number.isFinite(time)) return "just now";
  const seconds = Math.max(1, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} months ago`;
  return `${Math.floor(months / 12)} years ago`;
}

function placementLabel(value: PlacementType) {
  return value === "featured" ? "Featured" : "Standard";
}

function weekDisplayLabel(weeks: ProductWeek[], week: ProductWeek) {
  const index = weeks.findIndex((item) => item.slug === week.slug);
  return `Week${String(index + 1).padStart(2, "0")}`;
}

function firstLetter(value: string) {
  return (value.trim()[0] ?? "P").toUpperCase();
}

function firstUuid(values: string[]) {
  return values.find((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) ?? null;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
