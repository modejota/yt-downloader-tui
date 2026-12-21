import type { FormatCandidate } from "@/domain/media";

const FALLBACK_BITRATE_BY_GROUP_ID = new Map<string, number>([
  ["233", 48_000],
  ["139", 48_000],
  ["234", 128_000],
  ["140", 128_000],
]);

const DEFAULT_HLS_AUDIO_BITRATE_BPS = 128_000;

type HlsMediaAttributes = {
  readonly type: string | undefined;
  readonly uri: string | undefined;
  readonly groupId: string | undefined;
  readonly isDefault: boolean;
};

/** Parses key=value and key="quoted value" pairs from an #EXT-X-MEDIA tag payload. */
function parseExtXMediaAttributes(payload: string): HlsMediaAttributes {
  let type: string | undefined;
  let uri: string | undefined;
  let groupId: string | undefined;
  let isDefault = false;

  const pattern = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/gu;

  for (const match of payload.matchAll(pattern)) {
    const key = match[1];
    const value = match[3] ?? match[4] ?? "";

    switch (key) {
      case "TYPE":
        type = value;
        break;
      case "URI":
        uri = value;
        break;
      case "GROUP-ID":
        groupId = value;
        break;
      case "DEFAULT":
        isDefault = value === "YES";
        break;
    }
  }

  return { type, uri, groupId, isDefault };
}

type SgoapMetrics = {
  readonly contentLengthBytes: number | undefined;
  readonly durationSeconds: number | undefined;
};

/**
 * YouTube embeds the underlying audio stream's `clen` and `dur` inside the `/sgoap/.../` URL path
 * segment (e.g. `clen%3D8579372%3Bdur%3D530.065%3Bitag%3D140`).
 */
function parseSgoapMetrics(uri: string): SgoapMetrics {
  const segment = /\/sgoap\/([^/]+)/u.exec(uri)?.[1];

  if (segment === undefined) {
    return { contentLengthBytes: undefined, durationSeconds: undefined };
  }

  let decoded: string;

  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return { contentLengthBytes: undefined, durationSeconds: undefined };
  }

  let contentLengthBytes: number | undefined;
  let durationSeconds: number | undefined;

  for (const part of decoded.split(";")) {
    const [key, rawValue] = part.split("=");

    if (rawValue === undefined) continue;

    if (key === "clen") {
      const parsed = Number.parseInt(rawValue, 10);

      if (Number.isFinite(parsed) && parsed > 0) contentLengthBytes = parsed;
    } else if (key === "dur") {
      const parsed = Number.parseFloat(rawValue);

      if (Number.isFinite(parsed) && parsed > 0) durationSeconds = parsed;
    }
  }

  return { contentLengthBytes, durationSeconds };
}

function estimateBitrateBps(metrics: SgoapMetrics, groupId: string | undefined): number {
  if (
    metrics.contentLengthBytes !== undefined &&
    metrics.durationSeconds !== undefined &&
    metrics.durationSeconds > 0
  ) {
    return Math.round((metrics.contentLengthBytes * 8) / metrics.durationSeconds);
  }

  if (groupId !== undefined) {
    return FALLBACK_BITRATE_BY_GROUP_ID.get(groupId) ?? DEFAULT_HLS_AUDIO_BITRATE_BPS;
  }

  return DEFAULT_HLS_AUDIO_BITRATE_BPS;
}

/**
 * Extracts audio-only FormatCandidates from a YouTube HLS master playlist.
 * When the playlist marks default (original-language) audio renditions with `DEFAULT=YES`,
 * only those are kept so dubbed tracks never override the video's original audio.
 */
export function parseHlsAudioCandidates(masterPlaylist: string): readonly FormatCandidate[] {
  const entries: HlsMediaAttributes[] = [];

  for (const rawLine of masterPlaylist.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (!line.startsWith("#EXT-X-MEDIA:")) continue;

    const attrs = parseExtXMediaAttributes(line.slice("#EXT-X-MEDIA:".length));

    if (attrs.type === "AUDIO" && attrs.uri !== undefined && attrs.uri.length > 0) {
      entries.push(attrs);
    }
  }

  const hasDefault = entries.some((entry) => entry.isDefault);
  const selected = hasDefault ? entries.filter((entry) => entry.isDefault) : entries;

  const seenUrls = new Set<string>();
  const candidates: FormatCandidate[] = [];

  for (const entry of selected) {
    const url = entry.uri;

    if (url === undefined || seenUrls.has(url)) continue;
    seenUrls.add(url);

    const metrics = parseSgoapMetrics(url);

    candidates.push({
      role: "audio-only",
      formatId: entry.groupId ?? "hls-audio",
      url,
      container: "hls",
      audioCodec: "aac",
      bitrateBps: estimateBitrateBps(metrics, entry.groupId),
      approximateSizeBytes: metrics.contentLengthBytes,
    });
  }

  return candidates;
}

/** Extracts ordered segment URLs from an HLS media playlist, resolving relative paths against `baseUrl`. */
export function parseHlsMediaPlaylist(mediaPlaylist: string, baseUrl: string): readonly string[] {
  const segments: string[] = [];

  for (const rawLine of mediaPlaylist.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line.length === 0 || line.startsWith("#")) continue;

    try {
      segments.push(new URL(line, baseUrl).href);
    } catch {
      // Skip malformed entries rather than failing the whole playlist.
    }
  }

  return segments;
}
