import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "outbidproduct-preview-dev",
      configureServer(server) {
        server.middlewares.use("/api/products/preview", async (req, res, next) => {
          if ((req as { method?: string }).method !== "POST") {
            next();
            return;
          }
          try {
            const body = await readRequestBody(req);
            const input = JSON.parse(body || "{}") as { url?: string };
            const productUrl = parsePublicUrl(input.url ?? "");
            if (!productUrl) {
              sendJson(res, 400, { error: "Invalid product URL" });
              return;
            }
            const metadata = await fetchDevMetadata(productUrl);
            sendJson(res, 200, {
              productUrl: productUrl.toString(),
              title: metadata.title ?? readableNameFromUrl(productUrl),
              description: metadata.description ?? "",
              logoUrl: metadata.logoUrl ?? faviconUrl(productUrl),
              screenshotUrl: metadata.imageUrl ?? null,
              productType: inferProductType(productUrl),
              category: inferProductType(productUrl) === "Mobile App" ? "Mobile Apps" : "Website",
              platforms: inferProductType(productUrl) === "Mobile App" ? inferAppPlatforms(productUrl) : ["Web"]
            });
          } catch (error) {
            sendJson(res, 500, { error: error instanceof Error ? error.message : "Preview failed" });
          }
        });
      }
    }
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787"
    }
  }
});

async function readRequestBody(req: unknown) {
  return new Promise<string>((resolve, reject) => {
    const stream = req as { on: (event: string, callback: (chunk?: unknown) => void) => void };
    const chunks: string[] = [];
    stream.on("data", (chunk) => chunks.push(chunk instanceof Uint8Array ? new TextDecoder().decode(chunk) : String(chunk ?? "")));
    stream.on("end", () => resolve(chunks.join("")));
    stream.on("error", reject);
  });
}

async function fetchDevMetadata(productUrl: URL) {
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
}

function sendJson(res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body: string) => void }, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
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

function readableNameFromUrl(url: URL) {
  const host = url.hostname.replace(/^www\./, "");
  return host.split(".")[0].replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function faviconUrl(url: URL) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=128`;
}

function inferProductType(url: URL) {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return host === "apps.apple.com" || host === "play.google.com" ? "Mobile App" : "Website";
}

function inferAppPlatforms(url: URL) {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "apps.apple.com") return ["iOS"];
  if (host === "play.google.com") return ["Android"];
  return ["iOS", "Android"];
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

function cleanText(value: string | null | undefined, maxLength: number) {
  const cleaned = (value ?? "").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1).trim()}...` : cleaned;
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
