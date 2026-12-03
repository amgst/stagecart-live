import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { clean, json, proxyShop, readBody } from "../lib/proxy.server";
import { PUBLIC_STATUSES } from "../lib/shows.server";

const TYPES = new Set(["view", "product_click", "add_to_cart"]);

// POST /apps/stagecart/event  { showId, sid, type, productId? }
export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await proxyShop(request);
  const body = await readBody(request);
  const showId = clean(body.showId, 40);
  const sid = clean(body.sid, 64);
  const type = clean(body.type, 20);
  const productId = clean(body.productId, 80) || null;
  if (!sid || !TYPES.has(type)) return json({ error: "Bad event" }, 400);

  const show = await db.show.findFirst({
    where: { id: showId, shop },
    select: { id: true, status: true },
  });
  if (!show) return json({ error: "Not found" }, 404);
  if (!PUBLIC_STATUSES.includes(show.status)) return json({ ok: true, skipped: true });

  if (type === "view") {
    const seen = await db.showEvent.findFirst({
      where: { showId: show.id, sessionId: sid, type: "view" },
      select: { id: true },
    });
    if (seen) return json({ ok: true });
  }

  await db.showEvent.create({
    data: {
      showId: show.id,
      type,
      sessionId: sid,
      productId,
      replay: show.status === "ended",
    },
  });
  return json({ ok: true });
};
