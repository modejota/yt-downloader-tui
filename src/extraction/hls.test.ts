import { describe, expect, it } from "bun:test";

import { parseHlsAudioCandidates, parseHlsMediaPlaylist } from "@/extraction/hls";

const SAMPLE_MASTER_PLAYLIST = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:URI="https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/233/sgoap/clen%3D3233736%3Bdur%3D530.111%3Bgir%3Dyes%3Bitag%3D139/playlist/index.m3u8",TYPE=AUDIO,GROUP-ID="233",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
#EXT-X-MEDIA:URI="https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/234/sgoap/clen%3D8579372%3Bdur%3D530.065%3Bgir%3Dyes%3Bitag%3D140/playlist/index.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES,AUTOSELECT=YES
#EXT-X-STREAM-INF:BANDWIDTH=500000,AUDIO="234"
https://manifest.googlevideo.com/api/manifest/hls_playlist/video/index.m3u8
`;

describe("parseHlsAudioCandidates", () => {
  it("GIVEN a YouTube HLS master playlist WHEN parsing audio candidates THEN extracts audio-only HLS candidates with bitrate and size from sgoap", () => {
    const candidates = parseHlsAudioCandidates(SAMPLE_MASTER_PLAYLIST);

    expect(candidates).toEqual([
      {
        role: "audio-only",
        formatId: "233",
        url: "https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/233/sgoap/clen%3D3233736%3Bdur%3D530.111%3Bgir%3Dyes%3Bitag%3D139/playlist/index.m3u8",
        container: "hls",
        audioCodec: "aac",
        bitrateBps: Math.round((3233736 * 8) / 530.111),
        approximateSizeBytes: 3233736,
      },
      {
        role: "audio-only",
        formatId: "234",
        url: "https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/234/sgoap/clen%3D8579372%3Bdur%3D530.065%3Bgir%3Dyes%3Bitag%3D140/playlist/index.m3u8",
        container: "hls",
        audioCodec: "aac",
        bitrateBps: Math.round((8579372 * 8) / 530.065),
        approximateSizeBytes: 8579372,
      },
    ]);
  });

  it("GIVEN multi-language audio tracks WHEN DEFAULT=YES is present THEN keeps only the default language tracks", () => {
    const master = `#EXTM3U
#EXT-X-MEDIA:URI="https://example.test/dub-es.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Spanish",DEFAULT=NO
#EXT-X-MEDIA:URI="https://example.test/orig.m3u8",TYPE=AUDIO,GROUP-ID="234",NAME="Original",DEFAULT=YES
`;

    const candidates = parseHlsAudioCandidates(master);

    expect(candidates.map((candidate) => candidate.url)).toEqual([
      "https://example.test/orig.m3u8",
    ]);
  });

  it("GIVEN an audio entry without sgoap metadata WHEN parsing THEN falls back to known group bitrate", () => {
    const master = `#EXTM3U
#EXT-X-MEDIA:URI="https://example.test/low.m3u8",TYPE=AUDIO,GROUP-ID="233"
#EXT-X-MEDIA:URI="https://example.test/high.m3u8",TYPE=AUDIO,GROUP-ID="234"
`;

    const candidates = parseHlsAudioCandidates(master);

    expect(candidates.map((candidate) => candidate.bitrateBps)).toEqual([48_000, 128_000]);
    expect(candidates.every((candidate) => candidate.approximateSizeBytes === undefined)).toBe(
      true,
    );
  });

  it("GIVEN a playlist with no audio renditions WHEN parsing THEN returns an empty array", () => {
    expect(parseHlsAudioCandidates("#EXTM3U\n#EXT-X-VERSION:3\n")).toEqual([]);
  });
});

describe("parseHlsMediaPlaylist", () => {
  it("GIVEN a media playlist with absolute and relative segment URLs WHEN parsing THEN returns ordered resolved URLs", () => {
    const media = `#EXTM3U
#EXT-X-VERSION:3
#EXTINF:4.0,
https://cdn.example.test/seg0.ts
#EXTINF:5.0,
seg1.ts
#EXT-X-ENDLIST
`;

    expect(parseHlsMediaPlaylist(media, "https://cdn.example.test/dir/index.m3u8")).toEqual([
      "https://cdn.example.test/seg0.ts",
      "https://cdn.example.test/dir/seg1.ts",
    ]);
  });
});
