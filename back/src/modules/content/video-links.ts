import { CONTENT_LIMITS, type VideoProvider } from "./content.constants.js";

/**
 * YouTube and Vimeo links only (contract §7). Pure string parsing with the WHATWG URL parser — the backend never fetches
 * the link (no SSRF surface), never stores the client's URL, and never accepts embed HTML. Only the provider, the
 * validated id and (Vimeo unlisted) a validated hash are kept; the embed URL is rebuilt from them by the server.
 *
 * Accepted forms (http or https, no credentials, no port):
 *   youtube.com/watch?v=ID · m.youtube.com/watch?v=ID · youtu.be/ID · youtube.com/embed/ID · youtube.com/shorts/ID ·
 *   youtube.com/live/ID · youtube-nocookie.com/embed/ID           (ID: 11 characters of [A-Za-z0-9_-])
 *   vimeo.com/ID · vimeo.com/ID/HASH · player.vimeo.com/video/ID[?h=HASH]   (ID: 6–12 digits, HASH: 6–20 hex)
 */

export interface ParsedVideo {
  provider: VideoProvider;
  videoId: string;
  hash: string | null;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^[0-9]{6,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,20}$/;
const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);

export function parseVideoLink(raw: string): ParsedVideo | null {
  const text = raw.trim();
  if (text === "" || text.length > CONTENT_LIMITS.videoUrl.max || /[\s<>"'`]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    return parts.length === 1 && YT_ID.test(parts[0] as string) ? { provider: "youtube", videoId: parts[0] as string, hash: null } : null;
  }
  if (YT_HOSTS.has(host)) {
    let id: string | null = null;
    if (parts.length === 1 && parts[0] === "watch") id = url.searchParams.get("v");
    else if (parts.length === 2 && ["embed", "shorts", "live"].includes(parts[0] as string)) id = parts[1] as string;
    return id !== null && YT_ID.test(id) ? { provider: "youtube", videoId: id, hash: null } : null;
  }
  if (VIMEO_HOSTS.has(host)) {
    let id: string | undefined;
    let hash: string | null = null;
    if (host === "player.vimeo.com") {
      if (parts.length !== 2 || parts[0] !== "video") return null;
      id = parts[1];
      hash = url.searchParams.get("h");
    } else {
      if (parts.length < 1 || parts.length > 2) return null;
      id = parts[0];
      hash = parts[1] ?? null;
    }
    if (id === undefined || !VIMEO_ID.test(id)) return null;
    if (hash !== null && !VIMEO_HASH.test(hash)) return null;
    return { provider: "vimeo", videoId: id, hash };
  }
  return null;
}

/** The only embed URLs the platform ever produces (privacy-enhanced YouTube host; no autoplay). */
export function embedUrl(video: ParsedVideo): string {
  if (video.provider === "youtube") return `https://www.youtube-nocookie.com/embed/${video.videoId}?rel=0`;
  const url = new URL(`https://player.vimeo.com/video/${video.videoId}`);
  if (video.hash) url.searchParams.set("h", video.hash);
  url.searchParams.set("dnt", "1");
  return url.toString();
}
