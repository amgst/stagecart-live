import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { statsForShows } from "../lib/shows.server";
import { LocalTime } from "../components/LocalTime";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shows = await db.show.findMany({
    where: { shop: session.shop, status: "ended" },
    orderBy: { endedAt: "desc" },
    include: { _count: { select: { products: true } } },
  });
  const stats = await statsForShows(shows.map((s) => s.id));
  return {
    replays: shows.map((s) => ({
      id: s.id,
      title: s.title,
      endedAt: s.endedAt?.toISOString() ?? null,
      minutes:
        s.startedAt && s.endedAt
          ? Math.max(1, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 60000))
          : null,
      ready: Boolean(s.replayUrl) || s.provider === "demo",
      productCount: s._count.products,
      stats: stats[s.id],
    })),
  };
};

export default function Replays() {
  const { replays } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Replays">
      <s-section padding="none">
        {replays.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>
              When a show ends, its recording appears here. Replays stay
              shoppable in the storefront block, so shoppers can still add
              featured products to their cart.
            </s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Show</s-table-header>
              <s-table-header listSlot="inline">Replay</s-table-header>
              <s-table-header>Ended</s-table-header>
              <s-table-header format="numeric">Length (min)</s-table-header>
              <s-table-header format="numeric">Products</s-table-header>
              <s-table-header format="numeric">Live viewers</s-table-header>
              <s-table-header format="numeric">Replay viewers</s-table-header>
              <s-table-header format="numeric">Add to carts</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {replays.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell>
                    <s-link href={`/app/shows/${r.id}`}>{r.title}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    {r.ready ? (
                      <s-badge tone="success">Ready</s-badge>
                    ) : (
                      <s-badge tone="caution">Processing</s-badge>
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    <LocalTime iso={r.endedAt} />
                  </s-table-cell>
                  <s-table-cell>{r.minutes ?? "—"}</s-table-cell>
                  <s-table-cell>{r.productCount}</s-table-cell>
                  <s-table-cell>{r.stats.views - r.stats.replayViews}</s-table-cell>
                  <s-table-cell>{r.stats.replayViews}</s-table-cell>
                  <s-table-cell>{r.stats.addToCarts}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
