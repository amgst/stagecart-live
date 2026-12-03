/**
 * Streaming provider layer.
 *
 * - "mux": used when MUX_TOKEN_ID and MUX_TOKEN_SECRET are set. Creates a real
 *   Mux live stream (RTMPS ingest, HLS playback). When the stream ends, Mux
 *   turns the recording into an asset, which becomes the shoppable replay.
 *   MUX_TEST_MODE=true (the default) creates free, watermarked test streams.
 * - "demo": used when no Mux keys are set. Issues placeholder ingest details
 *   and plays a public HLS test video, so the rest of the app is testable.
 */

const MUX_API = "https://api.mux.com/video/v1";
const MUX_INGEST_URL = "rtmps://global-live.mux.com:443/app";
export const DEMO_PLAYBACK_URL =
  "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

export type ProviderName = "mux" | "demo";

export interface CreatedStream {
  provider: ProviderName;
  providerStreamId: string;
  ingestUrl: string;
  streamKey: string;
  playbackUrl: string;
}

export interface StreamStatus {
  /** idle = no encoder connected, active = receiving video */
  state: "idle" | "active" | "disabled" | "unknown";
  replayUrl: string | null;
}

export function activeProvider(): ProviderName {
  return process.env.MUX_TOKEN_ID && process.env.MUX_TOKEN_SECRET
    ? "mux"
    : "demo";
}

export function isMuxTestMode() {
  return process.env.MUX_TEST_MODE !== "false";
}

function muxHeaders() {
  const token = Buffer.from(
    `${process.env.MUX_TOKEN_ID}:${process.env.MUX_TOKEN_SECRET}`,
  ).toString("base64");
  return {
    Authorization: `Basic ${token}`,
    "Content-Type": "application/json",
  };
}

async function mux<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${MUX_API}${path}`, {
    ...init,
    headers: { ...muxHeaders(), ...(init.headers || {}) },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Mux ${init.method || "GET"} ${path} failed: ${res.status} ${text}`);
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json()) as { data: T };
  return json.data;
}

const hls = (playbackId: string) =>
  `https://stream.mux.com/${playbackId}.m3u8`;

interface MuxLiveStream {
  id: string;
  stream_key: string;
  status: "idle" | "active" | "disabled";
  playback_ids?: { id: string; policy: string }[];
  recent_asset_ids?: string[];
}

interface MuxAsset {
  id: string;
  status: string;
  playback_ids?: { id: string; policy: string }[];
}

export async function createStream(): Promise<CreatedStream> {
  if (activeProvider() === "demo") {
    return {
      provider: "demo",
      providerStreamId: `demo_${Date.now().toString(36)}`,
      ingestUrl: "rtmps://demo.invalid/live (add Mux keys for a real stream)",
      streamKey: "demo-stream-key",
      playbackUrl: DEMO_PLAYBACK_URL,
    };
  }

  const stream = await mux<MuxLiveStream>("/live-streams", {
    method: "POST",
    body: JSON.stringify({
      playback_policies: ["public"],
      new_asset_settings: { playback_policies: ["public"] },
      latency_mode: "low",
      reconnect_window: 60,
      test: isMuxTestMode(),
    }),
  });
  const playbackId = stream.playback_ids?.[0]?.id;
  if (!playbackId) throw new Error("Mux returned a live stream without a playback ID");

  return {
    provider: "mux",
    providerStreamId: stream.id,
    ingestUrl: MUX_INGEST_URL,
    streamKey: stream.stream_key,
    playbackUrl: hls(playbackId),
  };
}

export async function getStreamStatus(
  provider: string,
  providerStreamId: string | null,
): Promise<StreamStatus> {
  if (provider !== "mux" || !providerStreamId || activeProvider() !== "mux") {
    // Demo streams are always "active" and replay the demo video.
    return { state: "active", replayUrl: DEMO_PLAYBACK_URL };
  }

  const stream = await mux<MuxLiveStream>(`/live-streams/${providerStreamId}`);
  let replayUrl: string | null = null;
  const assetId = stream.recent_asset_ids?.at(-1);
  if (assetId) {
    const asset = await mux<MuxAsset>(`/assets/${assetId}`);
    const playbackId = asset.playback_ids?.[0]?.id;
    if (playbackId) replayUrl = hls(playbackId);
  }
  return { state: stream.status ?? "unknown", replayUrl };
}

/** Tell the provider the show is over so the recording is finalized. */
export async function completeStream(
  provider: string,
  providerStreamId: string | null,
) {
  if (provider !== "mux" || !providerStreamId || activeProvider() !== "mux") return;
  await mux(`/live-streams/${providerStreamId}/complete`, { method: "PUT" });
}

export async function deleteStream(
  provider: string,
  providerStreamId: string | null,
) {
  if (provider !== "mux" || !providerStreamId || activeProvider() !== "mux") return;
  try {
    await mux(`/live-streams/${providerStreamId}`, { method: "DELETE" });
  } catch (err) {
    console.warn("Could not delete Mux live stream", err);
  }
}
