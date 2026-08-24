import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleDollarSign,
  ExternalLink,
  Instagram,
  Layers3,
  Link2,
  Moon,
  ShieldCheck,
  Sun,
  Triangle,
  Trophy,
  UserRound,
  X
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import "./styles.css";

type Platform = "instagram" | "tiktok" | "x" | "facebook" | "youtube" | "threads" | "reddit";
type GroupStatus = "warming" | "open" | "full";

type Profile = {
  id: string;
  ownerId: string;
  groupNumber: number;
  platform: Platform;
  username: string;
  displayName: string;
  bio: string;
  profileUrl: string;
  avatarUrl?: string;
  fallbackBg: string;
  fallbackEmoji: string;
  followers: number;
  following: number;
  posts: number;
  isVerified: boolean;
  totalBidCents: number;
  bidReachedAt: string;
  clicks: number;
};

type BidGroup = {
  number: number;
  status: GroupStatus;
  visibleMinMembers: number;
  maxMembers: number;
  profiles: Profile[];
};

type Preview = {
  platform: Platform;
  username: string;
  profileUrl: string;
  displayName: string;
  bio: string;
  avatarUrl?: string;
  followers: number;
  following: number;
  posts: number;
  isVerified: boolean;
};

type ApiGroupRow = {
  group_number: number;
  status: GroupStatus;
  max_members: number;
  visible_min_members: number;
};

type ApiProfileRow = {
  id: string;
  owner_id?: string;
  platform: Platform;
  username: string;
  display_name?: string | null;
  bio?: string | null;
  profile_url: string;
  avatar_url?: string | null;
  fallback_avatar_bg?: string | null;
  fallback_avatar_emoji?: string | null;
  followers_count?: number | null;
  following_count?: number | null;
  posts_count?: number | null;
  is_verified?: number | boolean | null;
  total_bid_cents: number;
  bid_reached_at: string;
  clicks?: number | null;
};

const currentOwnerId = getOrSetOwnerId();
const minimumBidCents = 100;
const minIncrementCents = 100;
const openNextGroupAt = 70;
const maxGroupSize = 100;
const visibleMinMembers = 10;
const fallbackBgs = ["#FCE7F3", "#E0F2FE", "#DCFCE7", "#FEF3C7", "#EDE9FE", "#FFEDD5", "#CCFBF1", "#F1F5F9"];
const fallbackEmojis = ["cat", "dog", "panda", "bear", "fox", "rabbit", "koala", "tiger", "lion", "frog", "monkey", "pig"];

const seedProfiles: Profile[] = [
  {
    id: "p1",
    ownerId: "seed",
    groupNumber: 1,
    platform: "x",
    username: "elonmusk",
    displayName: "Elon Musk",
    bio: "Founder, builder, and public voice across technology, space, AI, and electric vehicles.",
    profileUrl: "https://x.com/elonmusk",
    fallbackBg: "#EDE9FE",
    fallbackEmoji: "fox",
    followers: 220000000,
    following: 1200,
    posts: 78000,
    isVerified: true,
    totalBidCents: 100,
    bidReachedAt: "2026-08-23T02:10:00.000Z",
    clicks: 84
  },
  {
    id: "p2",
    ownerId: "seed",
    groupNumber: 1,
    platform: "instagram",
    username: "cristiano",
    displayName: "Cristiano Ronaldo",
    bio: "Footballer, creator, and global sports personality.",
    profileUrl: "https://www.instagram.com/cristiano/",
    fallbackBg: "#FEF3C7",
    fallbackEmoji: "lion",
    followers: 650000000,
    following: 600,
    posts: 3900,
    isVerified: true,
    totalBidCents: 100,
    bidReachedAt: "2026-08-23T03:15:00.000Z",
    clicks: 121
  },
  {
    id: "p3",
    ownerId: "seed",
    groupNumber: 1,
    platform: "tiktok",
    username: "shou.time",
    displayName: "Shou Zi Chew",
    bio: "TikTok CEO sharing moments from product, culture, and the global creator community.",
    profileUrl: "https://www.tiktok.com/@shou.time",
    fallbackBg: "#DCFCE7",
    fallbackEmoji: "panda",
    followers: 1200000,
    following: 120,
    posts: 90,
    isVerified: true,
    totalBidCents: 100,
    bidReachedAt: "2026-08-23T05:28:00.000Z",
    clicks: 36
  }
];

function App() {
  const [groups, setGroups] = useState<BidGroup[]>(() => loadGroups());
  const [activeGroup, setActiveGroup] = useState(() => stableInitialGroup(loadGroups()));
  const [onlineCount] = useState(() => randomOnlineCount());
  const [profileInput, setProfileInput] = useState("");
  const [bidDollars, setBidDollars] = useState("25");
  const [avatarOverride, setAvatarOverride] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [claimTargetRank, setClaimTargetRank] = useState(1);
  const [notice, setNotice] = useState("Free launch mode is open. Submit a supported social profile URL and your listing will publish instantly.");

  const selectedGroup = groups.find((group) => group.number === activeGroup) ?? groups[0];
  const rankedProfiles = useMemo(() => rankProfiles(selectedGroup.profiles), [selectedGroup]);
  const minimumClaimCents = Math.max(minimumBidCents, (rankedProfiles[0]?.totalBidCents ?? 0) + minIncrementCents);
  const champions = useMemo(
    () => groups.map((group) => ({ group, champion: rankProfiles(group.profiles)[0] })).filter((item) => item.champion),
    [groups]
  );
  const mine = useMemo(
    () =>
      groups
        .flatMap((group) => rankProfiles(group.profiles).map((profile, index) => ({ profile, rank: index + 1 })))
        .filter(({ profile }) => profile.ownerId === currentOwnerId),
    [groups]
  );

  useEffect(() => {
    setBidDollars(formatDollarsForInput(minimumClaimCents));
  }, [minimumClaimCents]);

  useEffect(() => {
    let cancelled = false;
    async function loadRemoteRankings() {
      try {
        const remote = await fetchRemoteGroups(groups);
        if (!cancelled && remote.length) {
          setGroups((current) => mergeRemoteGroups(current, remote));
        }
      } catch {
        // The local seed board remains usable if the Worker API is unavailable.
      }
    }
    loadRemoteRankings();
    const timer = window.setInterval(loadRemoteRankings, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  function handlePreview() {
    const parsed = parseProfileInput(profileInput);
    if (!parsed) {
      setNotice("Please enter a valid Instagram, TikTok, X/Twitter, Facebook, YouTube, Threads, or Reddit profile URL.");
      setPreview(null);
      return;
    }
    const existing = groups.flatMap((group) => group.profiles).find((profile) => profile.platform === parsed.platform && normalizeUsername(profile.username) === parsed.username);
    if (existing) {
      setNotice("This profile is already listed. Please submit a different social profile URL.");
      setPreview(null);
      return;
    }
    setSelectedClaimId(null);
    setClaimTargetRank(1);
    setPreview(fakePreview(parsed.platform, parsed.username, parsed.profileUrl));
    setNotice("Profile preview is ready. Free launch mode will publish it instantly after you click Outbid.");
  }

  async function handlePay() {
    let paymentPreview = preview;
    if (!paymentPreview) {
      const parsed = parseProfileInput(profileInput);
      if (!parsed) {
        setNotice("Please enter a valid Instagram, TikTok, X/Twitter, Facebook, YouTube, Threads, or Reddit profile URL.");
        return;
      }
      const existing = groups.flatMap((group) => group.profiles).find((profile) => profile.platform === parsed.platform && normalizeUsername(profile.username) === parsed.username);
      if (existing) {
        setNotice("This profile is already listed. Please submit a different social profile URL.");
        return;
      }
      paymentPreview = fakePreview(parsed.platform, parsed.username, parsed.profileUrl);
      setSelectedClaimId(null);
      setClaimTargetRank(1);
      setPreview(paymentPreview);
      setNotice("Profile preview is ready. Free launch mode will publish it instantly after you click Outbid.");
    }
    const bidCents = Math.round(Number(bidDollars) * 100);
    if (!Number.isFinite(bidCents) || bidCents < minimumBidCents) {
      setNotice("首次出价最低为 $1，金额会以整数美分存储。");
      return;
    }

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: paymentPreview.profileUrl,
          amountCents: bidCents,
          currency: "USD",
          paymentProvider: "free",
          avatarUrl: avatarOverride || undefined
        })
      });
      const payload = (await response.json()) as { error?: string; minimumRequiredCents?: number; status?: string };
      if (!response.ok || payload.status !== "paid") {
        if (payload.minimumRequiredCents) setBidDollars(formatDollarsForInput(payload.minimumRequiredCents));
        setNotice(payload.error ?? "Free listing could not be published. Please try again.");
        return;
      }
      const remote = await fetchRemoteGroups(groups);
      if (remote.length) {
        setGroups((current) => mergeRemoteGroups(current, remote));
      }
      setProfileInput("");
      setPreview(null);
      setAvatarOverride("");
      setSelectedClaimId(null);
      setClaimTargetRank(1);
      setNotice("Success. Your free listing is live on the leaderboard.");
      return;
    } catch {
      setNotice("Worker API is unavailable. Please try again after the site connection recovers.");
      return;
    }
  }

  function moveGroup(direction: -1 | 1) {
    const index = groups.findIndex((group) => group.number === activeGroup);
    const next = groups[(index + direction + groups.length) % groups.length];
    setActiveGroup(next.number);
    setSelectedClaimId(null);
    setClaimTargetRank(1);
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
          <strong>{onlineCount} online</strong>
          <span>· {groups.reduce((sum, group) => sum + group.profiles.length, 0).toLocaleString()} promoted accounts</span>
          <span>· GROUP {groupLabel(selectedGroup.number)}</span>
        </div>

        <h1>
          Claim #{claimTargetRank} in GROUP {groupLabel(selectedGroup.number)} for
          <span className="amount-control">
            <span className="free-badge amount-free-badge">Free</span>
            <button className="amount-step" onClick={() => setBidDollars(String(Math.max(1, Number(bidDollars || 0) - 1)))} aria-label="Decrease bid">-</button>
            <label className="amount-label" aria-label="Bid amount">
              <span>$</span>
              <input
                inputMode="decimal"
                value={bidDollars}
                style={{ width: `${Math.max(bidDollars.length || 1, 1)}ch` }}
                onChange={(event) => setBidDollars(normalizeMoneyInput(event.target.value))}
              />
            </label>
            <button className="amount-step" onClick={() => setBidDollars(String(Number(bidDollars || 0) + 1))} aria-label="Increase bid">+</button>
          </span>
        </h1>

        <p className="hero-text">
          New spots start at $1. Choosing less than the #1 amount still puts you on the board at whatever place that amount can take.
        </p>

        <div className="claim-box">
          <div className="claim-input">
            <Link2 size={22} />
            <input value={profileInput} onChange={(event) => {
              setProfileInput(event.target.value);
              setSelectedClaimId(null);
              setClaimTargetRank(1);
            }} placeholder="Your social profile URL" />
          </div>
          <button className={`outbid-action ${profileInput.trim() ? "is-ready" : ""}`} onClick={handlePay}>
            <span className="free-badge action-free-badge">Free</span>
            <CircleDollarSign size={20} />
            Outbid
          </button>
        </div>

        <div className="claim-details">
          {preview ? (
            <div className="inline-preview">
              <Avatar profile={{ ...preview, fallbackBg: "#F1F5F9", fallbackEmoji: "spark" }} />
              <div>
                <div className="name-line">
                  <strong>{preview.displayName}</strong>
                  {preview.isVerified && <CheckCircle2 size={16} />}
                </div>
                <span>@{preview.username} · {platformLabel(preview.platform)}</span>
              </div>
            </div>
          ) : (
            <span>Already on the list? Enter the same profile URL and up your bid.</span>
          )}
        </div>
      </section>

      <section className="notice" role="status">
        <ShieldCheck size={18} />
        <span>{notice}</span>
      </section>

      <div className="workspace">
        <section className="leaderboard" id="leaderboard">
          <div className="leaderboard-head">
            <div>
              <h2>GROUP {groupLabel(selectedGroup.number)}</h2>
            </div>
            <div className="group-controls">
              <button className="icon-button" onClick={() => moveGroup(-1)} aria-label="Previous group"><ArrowLeft size={18} /></button>
              <div className="group-tabs" aria-label="Choose group">
                {groups.map((group) => (
                  <button className={group.number === activeGroup ? "active" : ""} key={group.number} onClick={() => {
                    setActiveGroup(group.number);
                    setSelectedClaimId(null);
                    setClaimTargetRank(1);
                  }}>
                    {groupLabel(group.number)}
                  </button>
                ))}
              </div>
              <button className="icon-button" onClick={() => moveGroup(1)} aria-label="Next group"><ArrowRight size={18} /></button>
            </div>
          </div>

          <div className="rank-list">
            {rankedProfiles.map((profile, index) => (
              <ProfileRow key={profile.id} profile={profile} rank={index + 1} isSelected={selectedClaimId === profile.id} onVisit={() => recordProfileClick(profile)} onBoost={() => {
                setSelectedClaimId(profile.id);
                setClaimTargetRank(Math.max(1, index));
                setProfileInput("");
                setPreview(null);
                setBidDollars(String(Math.ceil(nextBidToBeat(rankedProfiles, index) / 100)));
                document.querySelector("#submit")?.scrollIntoView({ behavior: "smooth" });
              }} />
            ))}
          </div>
        </section>
      </div>

      <section className="champions" id="groups" aria-label="Group champions">
        {champions.map(({ group, champion }) => (
          <button className="champion" key={group.number} onClick={() => setActiveGroup(group.number)}>
            <div className="champion-main">
              <div className="champion-avatar">{firstLetter(champion.displayName || champion.username)}</div>
              <div>
                <span>GROUP {groupLabel(group.number)}</span>
                <strong>{champion.displayName}</strong>
              </div>
            </div>
            <em>{formatMoney(champion.totalBidCents)}</em>
          </button>
        ))}
      </section>

      <section className="info-section" id="rules">
        <div className="section-title">
          <div>
            <p>Rules</p>
            <h2>How ranking works</h2>
          </div>
          <Trophy size={24} />
        </div>
        <div className="rule-grid">
          <article>
            <strong>Automatic groups</strong>
            <span>Accounts are assigned to A, B, C and onward automatically after submission. Submitters cannot choose or switch groups.</span>
          </article>
          <article>
            <strong>Bid order</strong>
            <span>Each group ranks by the displayed bid amount, then by who reached that amount first. Minimum new listing is $1; each step is $1.</span>
          </article>
          <article>
            <strong>Free launch</strong>
            <span>During free launch mode, Outbid publishes directly after server validation. Duplicate profile URLs are not accepted.</span>
          </article>
        </div>
      </section>

      <section className="info-section" id="about">
        <div className="section-title">
          <div>
            <p>About</p>
            <h2>Built for social discovery</h2>
          </div>
          <ShieldCheck size={24} />
        </div>
        <p className="about-copy">
          OutbidSocial is a free launch exposure board for X, Instagram, TikTok, Facebook, YouTube, Threads, and Reddit accounts. Grouped leaderboards prevent a single global #1 from absorbing all attention, while random group exposure keeps newer accounts visible.
        </p>
      </section>

      <section className="my-listings" id="mine">
        <div className="section-title">
          <div>
            <p>Owner console</p>
            <h2>My listings</h2>
          </div>
          <UserRound size={24} />
        </div>
        {mine.length === 0 ? (
          <div className="empty-state">
            <Layers3 size={24} />
            <span>Your submitted accounts will appear here for avatar edits and rank checks.</span>
          </div>
        ) : (
          <div className="mine-grid">
            {mine.map(({ profile, rank }) => (
              <article className="mine-card" key={profile.id}>
                <Avatar profile={profile} />
                <div>
                  <strong>{profile.displayName}</strong>
                  <span>GROUP {groupLabel(profile.groupNumber)} · Rank #{rank}</span>
                </div>
                <b>{formatMoney(profile.totalBidCents)}</b>
              </article>
            ))}
          </div>
        )}
      </section>
      <SiteFooter />
    </main>
  );

  function recordProfileClick(profile: Profile) {
    setGroups((current) => {
      const updated = current.map((group) => ({
        ...group,
        profiles: group.profiles.map((item) => (item.id === profile.id ? { ...item, clicks: item.clicks + 1 } : item))
      }));
      persistGroups(updated);
      return updated;
    });

    if (profile.ownerId === "seed" || profile.id.startsWith("local-")) return;
    const body = JSON.stringify({ source: "leaderboard" });
    const url = `/api/profiles/${profile.id}/click`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      return;
    }
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }
}

function SiteHeader() {
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem("outbid-social-theme") === "dark" ? "dark" : "light"));

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("outbid-social-theme", theme);
  }, [theme]);

  return (
    <header className="topbar">
      <a className="brand" href="/">
        <BrandMark />
        <span>OutbidSocial</span>
      </a>
      <nav>
        <a href="/#leaderboard">Leaderboard</a>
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
          <span>OutbidSocial</span>
        </a>
        <p>Paid social discovery, grouped leaderboards, verified one-time bids.</p>
      </div>
      <div className="footer-col">
        <strong>Explore</strong>
        <a href="/">Home</a>
        <a href="/#leaderboard">Leaderboard</a>
        <a href="/rules">Rules</a>
        <a href="/about">About</a>
        <a href="/sitemap.xml">Sitemap</a>
      </div>
      <div className="footer-col">
        <strong>Contact</strong>
        <a href="mailto:tiktreeapp@gmail.com">tiktreeapp@gmail.com</a>
      </div>
      <div className="footer-col">
        <strong>Legal</strong>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
      </div>
      <div className="footer-bottom">© 2026 OutbidSocial. All rights reserved.</div>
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
    let confirmedReturn = false;
    async function checkOrder() {
      try {
        if (!confirmedReturn && params.get("signature")) {
          confirmedReturn = true;
          await fetch(`/api/orders/${requestId}/confirm-creem-return`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(creemReturnParams(params))
          });
        }
        const response = await fetch(`/api/orders/${requestId}/status`);
        if (!response.ok) throw new Error("Order status unavailable");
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
      ? "Your checkout was canceled. No ranking change will be made."
      : status === "paid"
        ? "Creem confirmed the payment webhook. Your listing or top-up is now eligible for ranking."
        : status === "missing"
          ? "The checkout returned without a recognizable order id. Please contact support with your Creem checkout id."
          : "Creem returned you to OutbidSocial. Rankings update after the signed webhook arrives, which can take a few seconds.";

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
        <a className="outbid-action is-ready" href="/">Back to leaderboard</a>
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
            {section.body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}

function getStaticPage(pathname: string): StaticPageContent | null {
  const pages: Record<string, StaticPageContent> = {
    "/rules": {
      eyebrow: "Rules",
      title: "How OutbidSocial Works",
      intro: "OutbidSocial is a public leaderboard for social profiles. During free launch mode, rank is earned by the displayed bid amount without checkout, grouped automatically so attention is not captured by one global board.",
      sections: [
        {
          title: "Ranking",
          body: [
            "Each group ranks active listings by displayed bid amount, highest first. If two listings have the same amount, the listing that reached that amount first keeps the higher rank.",
            "A new listing must meet the current required amount shown on the page. During free launch mode, the amount is still stored as integer cents for ranking continuity, but no checkout is required."
          ]
        },
        {
          title: "Groups",
          body: [
            "Listings are assigned to lettered groups automatically: A, B, C, and onward. Submitters cannot choose their group or move a listing between groups.",
            "Groups keep exposure fair. Visitors can switch groups, and new groups become publicly visible as they grow."
          ]
        },
        {
          title: "What You Can List",
          body: [
            "You may submit one public profile URL from Instagram, TikTok, X/Twitter, Facebook, YouTube, Threads, or Reddit. Bare @username entries, short links, private profiles, spam, impersonation, illegal content, adult content, and group chat or invite links are not allowed.",
            "The submitter manages the listing from the same browser session, but submission does not prove ownership of the underlying social account. Verification status is reserved for future account ownership checks."
          ]
        },
        {
          title: "Free Launch Mode",
          body: [
            "While payment review is paused, clicking Outbid publishes a valid listing directly after server-side validation.",
            "The same platform profile can only be submitted once. Future paid checkout support may reuse the displayed amount and ranking history."
          ]
        }
      ]
    },
    "/about": {
      eyebrow: "About",
      title: "Built for Social Discovery",
      intro: "OutbidSocial helps social profiles buy transparent placement without turning the entire site into a single winner-takes-all auction.",
      sections: [
        {
          title: "Why Groups",
          body: [
            "A single leaderboard tends to over-reward the first few expensive bids. OutbidSocial uses automatic groups so more profiles can receive meaningful exposure while still rewarding higher bids inside each group."
          ]
        },
        {
          title: "Free Launch",
          body: [
            "OutbidSocial is currently open in free launch mode while payment processing is paused. We do not sell subscriptions in the current product."
          ]
        },
        {
          title: "Contact",
          body: ["Questions, abuse reports, and listing support: tiktreeapp@gmail.com"]
        }
      ]
    },
    "/terms": {
      eyebrow: "Legal",
      title: "Terms of Service",
      intro: "Last updated: August 23, 2026. By accessing or using OutbidSocial, you agree to these Terms.",
      sections: [
        {
          title: "Service",
          body: [
            "OutbidSocial provides a leaderboard for public social media profiles. During free launch mode, listings are ranked inside automatically assigned groups based on the displayed bid amount selected at submission.",
            "We may modify, pause, remove, or refuse listings that violate these Terms, platform rules, anti-abuse rules, or applicable law."
          ]
        },
        {
          title: "Free Launch and Future Payments",
          body: [
            "Payment processing is currently paused, so valid submissions can be published without checkout.",
            "The displayed amount is still stored as an integer number of cents for ranking continuity. If payments are re-enabled later, one-time checkout terms may be added before payment is accepted.",
            "Submitting the same platform profile more than once is not allowed."
          ]
        },
        {
          title: "Refunds and Disputes",
          body: [
            "No payment is collected during free launch mode, so refunds do not apply to free submissions.",
            "If payment processing is re-enabled later, refund, dispute, chargeback, fraud review, and payment reversal terms may reduce the effective bid, remove a listing, or change ranking."
          ]
        },
        {
          title: "User Responsibilities",
          body: [
            "You are responsible for the profile URL you submit. You may not submit spam, impersonation, adult content, illegal content, malware, misleading content, or private/inaccessible profiles.",
            "Submitting a URL gives you management rights for the listing in OutbidSocial from the same browser session, but it does not prove that you own the social media account."
          ]
        },
        {
          title: "Disclaimers",
          body: [
            "The service is provided as is. We do not guarantee traffic, clicks, follower growth, sales, uninterrupted availability, or any particular business outcome.",
            "To the maximum extent permitted by law, OutbidSocial is not liable for indirect, incidental, consequential, or lost-profit damages."
          ]
        },
        {
          title: "Contact",
          body: ["For questions about these Terms, contact tiktreeapp@gmail.com."]
        }
      ]
    },
    "/privacy": {
      eyebrow: "Legal",
      title: "Privacy Policy",
      intro: "Last updated: August 23, 2026. This policy explains what OutbidSocial collects and how we use it.",
      sections: [
        {
          title: "Information We Collect",
          body: [
            "We create an anonymous owner ID and session cookie so you can manage listings from the same browser. The owner ID is an eight-digit numeric identifier beginning with 10.",
            "When you submit a profile, we store the platform, username, normalized URL, public profile metadata, avatar choices, group assignment, bid totals, and listing status.",
            "During free launch mode, we do not collect payment details. If payment processing is re-enabled later, third-party payment processors may collect payment details, and we may store order IDs, checkout IDs, payment status, payer email when provided, webhook event IDs, amounts, refunds, and dispute status."
          ]
        },
        {
          title: "How We Use Information",
          body: [
            "We use information to preview profiles, create listings, update rankings, prevent duplicate submissions, measure activity, and improve the service.",
            "We may record impressions and clicks to measure listing performance and detect abuse."
          ]
        },
        {
          title: "Sharing",
          body: [
            "We do not sell personal information. We share data only with service providers needed to operate the product, including hosting providers such as Cloudflare, future payment processors if payments are re-enabled, or when required by law.",
            "Listings are public. Public profile information, rank, group, and bid amount may be visible to visitors."
          ]
        },
        {
          title: "Security and Retention",
          body: [
            "We use reasonable technical measures such as secure cookies, hashed session tokens, server-side validation, and database access controls.",
            "We retain listing, order, and event records for audit, fraud prevention, abuse handling, accounting where applicable, and legal compliance."
          ]
        },
        {
          title: "Your Choices",
          body: [
            "You can request help with listing management, access, correction, or deletion by contacting us. Some payment and audit records may need to be retained where required by law or platform policy.",
            "Contact: tiktreeapp@gmail.com."
          ]
        }
      ]
    }
  };
  return pages[pathname] ?? null;
}

function ProfileRow({ profile, rank, isSelected, onVisit, onBoost }: { profile: Profile; rank: number; isSelected: boolean; onVisit: () => void; onBoost: () => void }) {
  return (
    <article className={`profile-row ${rank <= 3 ? `top-rank rank-${rank}` : ""}`}>
      <a className="profile-click-target" href={profile.profileUrl} target="_blank" rel="noreferrer" onClick={onVisit} aria-label={`Open ${profile.displayName}`}>
        <div className="rank">#{rank}</div>
        <Avatar profile={profile} />
        <div className="profile-main">
          <div className="name-line">
            <strong>{profile.displayName}</strong>
            {profile.isVerified && <CheckCircle2 size={16} />}
            <PlatformIcon platform={profile.platform} />
          </div>
          <span>@{profile.username} · {compactNumber(profile.followers)} followers</span>
          <p>{profile.bio}</p>
          <div className="profile-meta">
            <span>{relativeAddedTime(profile.bidReachedAt)}</span>
            <strong>{profile.clicks.toLocaleString()} clicks</strong>
          </div>
        </div>
      </a>
      <div className="bid-stack">
        <strong>{formatMoney(profile.totalBidCents)}</strong>
        <button className={`claim-tile ${isSelected ? "is-selected" : ""}`} onClick={onBoost} aria-label={`Claim ${profile.displayName}`}>
          <Triangle size={22} />
          <span>Claim</span>
        </button>
        <div className="qr-tile" aria-label={`QR code for ${profile.displayName}`}>
          <QRCodeSVG value={profile.profileUrl} size={58} bgColor="transparent" fgColor="#202024" marginSize={1} />
        </div>
        <a href={profile.profileUrl} target="_blank" rel="noreferrer" onClick={onVisit} aria-label={`Open ${profile.displayName}`}><ExternalLink size={16} /></a>
      </div>
    </article>
  );
}

function Avatar({ profile }: { profile: Pick<Profile, "displayName" | "avatarUrl" | "fallbackBg" | "fallbackEmoji"> }) {
  if (profile.avatarUrl) return <img className="avatar" src={profile.avatarUrl} alt="" />;
  return (
    <div className="avatar fallback" style={{ background: profile.fallbackBg }}>
      {firstLetter(profile.displayName)}
    </div>
  );
}

function PlatformIcon({ platform }: { platform: Platform }) {
  if (platform === "instagram") return <Instagram size={16} />;
  if (platform === "x") return <X size={16} />;
  if (platform === "tiktok") return <img className="tiktok-icon" src="https://assets.streamlinehq.com/image/private/w_100,h_100,ar_1/f_auto/v1/icons/5/tiktok-icon-uk3om6qh7xlx7ly8eaqwkm.png/tiktok-icon-mqgb2llqxfg0eoy50fgzhe.png?_a=DATAiZAAZAA0" alt="TikTok" />;
  return <span className={`platform-badge platform-${platform}`}>{platformShortLabel(platform)}</span>;
}

function parseProfileInput(value: string): { platform: Platform; username: string; profileUrl: string } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("@")) return null;

  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    if (host === "instagram.com" && parts[0]) {
      const username = normalizeUsername(parts[0]);
      return username ? { platform: "instagram", username, profileUrl: `https://www.instagram.com/${username}/` } : null;
    }
    if (host === "tiktok.com" && parts[0]?.startsWith("@")) {
      const username = normalizeUsername(parts[0].slice(1));
      return username ? { platform: "tiktok", username, profileUrl: `https://www.tiktok.com/@${username}` } : null;
    }
    if ((host === "x.com" || host === "twitter.com") && parts[0]) {
      const username = normalizeUsername(parts[0]);
      return username ? { platform: "x", username, profileUrl: `https://x.com/${username}` } : null;
    }
    if ((host === "facebook.com" || host === "fb.com") && parts[0]) {
      const username = normalizeUsername(parts[0]);
      if (!username || ["profile.php", "share", "story.php", "watch", "reel", "photo"].includes(username)) return null;
      return { platform: "facebook", username, profileUrl: `https://www.facebook.com/${username}` };
    }
    if ((host === "youtube.com" || host === "m.youtube.com") && parts[0]) {
      if (parts[0].startsWith("@")) {
        const username = normalizeUsername(parts[0].slice(1));
        return username ? { platform: "youtube", username, profileUrl: `https://www.youtube.com/@${username}` } : null;
      }
      if (["channel", "c", "user"].includes(parts[0]) && parts[1]) {
        const username = normalizeUsername(parts[1]);
        return username ? { platform: "youtube", username, profileUrl: `https://www.youtube.com/${parts[0]}/${username}` } : null;
      }
    }
    if ((host === "threads.net" || host === "threads.com") && parts[0]) {
      const username = normalizeUsername(parts[0].replace(/^@/, ""));
      return username ? { platform: "threads", username, profileUrl: `https://www.threads.net/@${username}` } : null;
    }
    if (host === "reddit.com" && parts[0] && parts[1] && ["user", "u"].includes(parts[0])) {
      const username = normalizeUsername(parts[1]);
      return username ? { platform: "reddit", username, profileUrl: `https://www.reddit.com/user/${username}` } : null;
    }
  } catch {
    return null;
  }
  return null;
}

function fakePreview(platform: Platform, username: string, profileUrl: string, existing?: Profile): Preview {
  const seed = hashCode(username);
  return {
    platform,
    username,
    profileUrl,
    displayName: existing?.displayName ?? username.replace(/[._-]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase()),
    bio: existing?.bio ?? `Public ${platformLabel(platform)} profile competing for a better slot inside its group.`,
    avatarUrl: existing?.avatarUrl,
    followers: existing?.followers ?? 1200 + (seed % 900000),
    following: existing?.following ?? 80 + (seed % 1200),
    posts: existing?.posts ?? 12 + (seed % 5000),
    isVerified: existing?.isVerified ?? seed % 5 === 0
  };
}

function chooseGroupForNewProfile(groups: BidGroup[]) {
  const accepting = groups.find((group) => group.profiles.length < openNextGroupAt) ?? groups.find((group) => group.profiles.length < maxGroupSize);
  if (accepting) return accepting;
  const nextNumber = Math.min(26, Math.max(...groups.map((group) => group.number)) + 1);
  const group: BidGroup = { number: nextNumber, status: "warming", visibleMinMembers, maxMembers: maxGroupSize, profiles: [] };
  groups.push(group);
  return group;
}

function loadGroups(): BidGroup[] {
  const stored = localStorage.getItem("outbid-social-groups-v4");
  if (stored) return JSON.parse(stored) as BidGroup[];
  const groups: BidGroup[] = [
    { number: 1, status: "open", visibleMinMembers, maxMembers: maxGroupSize, profiles: seedProfiles.filter((profile) => profile.groupNumber === 1) }
  ];
  persistGroups(groups);
  return groups;
}

function persistGroups(groups: BidGroup[]) {
  localStorage.setItem("outbid-social-groups-v4", JSON.stringify(groups));
}

async function fetchRemoteGroups(baseGroups: BidGroup[]) {
  const groupsResponse = await fetch("/api/groups");
  if (!groupsResponse.ok) return [];
  const groupsPayload = (await groupsResponse.json()) as { groups?: ApiGroupRow[] };
  const groupNumbers = new Set([
    ...baseGroups.map((group) => group.number),
    ...(groupsPayload.groups ?? []).map((group) => group.group_number)
  ]);

  const remoteGroups = await Promise.all(
    [...groupNumbers].sort((a, b) => a - b).map(async (number) => {
      const response = await fetch(`/api/groups/${number}`);
      if (!response.ok) return null;
      const payload = (await response.json()) as { group: ApiGroupRow; profiles?: ApiProfileRow[] };
      return {
        number: payload.group.group_number,
        status: payload.group.status,
        visibleMinMembers: payload.group.visible_min_members,
        maxMembers: payload.group.max_members,
        profiles: (payload.profiles ?? []).map((profile) => mapApiProfile(profile, payload.group.group_number))
      } satisfies BidGroup;
    })
  );

  return remoteGroups.filter((group): group is BidGroup => Boolean(group));
}

function mergeRemoteGroups(current: BidGroup[], remote: BidGroup[]) {
  const currentByNumber = new Map(current.map((group) => [group.number, group]));
  const remoteByNumber = new Map(remote.map((group) => [group.number, group]));
  const groupNumbers = new Set([...currentByNumber.keys(), ...remoteByNumber.keys()]);

  return [...groupNumbers].sort((a, b) => a - b).map((number) => {
    const localGroup = currentByNumber.get(number);
    const remoteGroup = remoteByNumber.get(number);
    if (!remoteGroup) return localGroup!;

    const remoteKeys = new Set(remoteGroup.profiles.map((profile) => `${profile.platform}:${normalizeUsername(profile.username)}`));
    const seedProfiles = (localGroup?.profiles ?? []).filter((profile) => profile.ownerId === "seed" && !remoteKeys.has(`${profile.platform}:${normalizeUsername(profile.username)}`));
    const localOwnedProfiles = (localGroup?.profiles ?? []).filter((profile) => profile.ownerId !== "seed" && profile.id.startsWith("local-") && !remoteKeys.has(`${profile.platform}:${normalizeUsername(profile.username)}`));

    return {
      number,
      status: remoteGroup.status,
      visibleMinMembers: remoteGroup.visibleMinMembers,
      maxMembers: remoteGroup.maxMembers,
      profiles: rankProfiles([...remoteGroup.profiles, ...seedProfiles, ...localOwnedProfiles])
    };
  });
}

function mapApiProfile(profile: ApiProfileRow, groupNumber: number): Profile {
  const fallback = pickFallback(normalizeUsername(profile.username));
  return {
    id: profile.id,
    ownerId: profile.owner_id ?? "remote",
    groupNumber,
    platform: profile.platform,
    username: profile.username,
    displayName: profile.display_name ?? profile.username,
    bio: profile.bio ?? "",
    profileUrl: profile.profile_url,
    avatarUrl: profile.avatar_url ?? undefined,
    fallbackBg: profile.fallback_avatar_bg ?? fallback.bg,
    fallbackEmoji: profile.fallback_avatar_emoji ?? fallback.emoji,
    followers: profile.followers_count ?? 0,
    following: profile.following_count ?? 0,
    posts: profile.posts_count ?? 0,
    isVerified: Boolean(profile.is_verified),
    totalBidCents: profile.total_bid_cents,
    bidReachedAt: profile.bid_reached_at,
    clicks: profile.clicks ?? 0
  };
}

function rankProfiles(profiles: Profile[]) {
  return [...profiles].sort((a, b) => b.totalBidCents - a.totalBidCents || new Date(a.bidReachedAt).getTime() - new Date(b.bidReachedAt).getTime() || a.id.localeCompare(b.id));
}

function nextBidToBeat(profiles: Profile[], index: number) {
  const target = profiles[Math.max(0, index - 1)] ?? profiles[index];
  return target.totalBidCents + minIncrementCents;
}

function stableInitialGroup(groups: BidGroup[]) {
  const ownProfile = groups.flatMap((group) => group.profiles).find((profile) => profile.ownerId === currentOwnerId);
  if (ownProfile) return ownProfile.groupNumber;
  return groups[0].number;
}

function getOrSetOwnerId() {
  const existing = localStorage.getItem("outbid-social-owner");
  if (existing && /^10\d{6}$/.test(existing)) return existing;
  const owner = `10${Math.floor(Math.random() * 1_000_000).toString().padStart(6, "0")}`;
  localStorage.setItem("outbid-social-owner", owner);
  return owner;
}

function pickFallback(username: string) {
  const seed = hashCode(username);
  return {
    bg: fallbackBgs[seed % fallbackBgs.length],
    emoji: fallbackEmojis[seed % fallbackEmojis.length]
  };
}

function normalizeUsername(username: string) {
  return username.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9._-]/g, "");
}

function hashCode(value: string) {
  return Math.abs([...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 7));
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

function formatDollarsForInput(cents: number) {
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}

function normalizeMoneyInput(value: string) {
  const cleaned = value.replace(/[^\d.]/g, "");
  const [dollars, cents = ""] = cleaned.split(".");
  return cents ? `${dollars}.${cents.slice(0, 2)}` : dollars;
}

function compactNumber(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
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

function randomOnlineCount() {
  return 11 + Math.floor(Math.random() * 89);
}

function platformLabel(platform: Platform) {
  const labels: Record<Platform, string> = {
    x: "X",
    instagram: "Instagram",
    tiktok: "TikTok",
    facebook: "Facebook",
    youtube: "YouTube",
    threads: "Threads",
    reddit: "Reddit"
  };
  return labels[platform];
}

function platformShortLabel(platform: Platform) {
  const labels: Record<Platform, string> = {
    x: "X",
    instagram: "IG",
    tiktok: "TT",
    facebook: "f",
    youtube: "YT",
    threads: "Th",
    reddit: "R"
  };
  return labels[platform];
}

function groupLabel(group: number) {
  return String.fromCharCode(64 + Math.max(1, Math.min(26, group)));
}

function firstLetter(value: string) {
  return (value.trim()[0] ?? "A").toUpperCase();
}

function firstUuid(values: string[]) {
  return values.find((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) ?? null;
}

function creemReturnParams(params: URLSearchParams) {
  return {
    checkout_id: params.get("checkout_id"),
    order_id: params.get("order_id"),
    customer_id: params.get("customer_id"),
    subscription_id: params.get("subscription_id"),
    product_id: params.get("product_id"),
    request_id: params.get("request_id"),
    signature: params.get("signature")
  };
}

function emojiWord(word: string) {
  const map: Record<string, string> = {
    cat: "C",
    dog: "D",
    panda: "P",
    bear: "B",
    fox: "F",
    rabbit: "R",
    koala: "K",
    tiger: "T",
    lion: "L",
    frog: "G",
    monkey: "M",
    pig: "P",
    spark: "S"
  };
  return map[word] ?? "A";
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
