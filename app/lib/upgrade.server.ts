import db from "../db.server";
import { upgradeVideoSources } from "./video.server";

type AdminGraphql = Parameters<typeof upgradeVideoSources>[0];

/**
 * One-time upgrade of videos added before previews and adaptive streaming.
 * Cheap when there's nothing to do: one indexed query.
 */
export async function upgradeOutdatedVideos(graphql: AdminGraphql, shop: string) {
  const outdated = await db.show.findMany({
    where: { shop, provider: "video", playbackUrl: { not: null }, previewUrl: null },
    select: { id: true, playbackUrl: true },
  });
  if (!outdated.length) return;
  try {
    await upgradeVideoSources(
      graphql,
      outdated.map((s) => ({ id: s.id, playbackUrl: s.playbackUrl! })),
      (id, data) => db.show.update({ where: { id }, data }),
    );
  } catch (err) {
    console.error("Could not upgrade video sources", err);
  }
}
