import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { statsForShows, emptyStats } from "../lib/shows.server";
import { activeProvider } from "../lib/streaming.server";
import { LocalTime, StatusBadge } from "../components/LocalTime";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shows = await db.show.findMany({
    where: { shop: session.shop },
    orderBy: [{ scheduledAt: "desc" }, { createdAt: "desc" }],
    include: { _count: { select: { products: true } } },
  });
  const stats = await statsForShows(shows.map((s) => s.id));
  const totals = Object.values(stats).reduce((acc, s) => {
    acc.views += s.views;
    acc.clicks += s.clicks;
    acc.addToCarts += s.addToCarts;
    return acc;
  }, emptyStats());

  return {
    provider: activeProvider(),
    totals,
    shows: shows.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      scheduledAt: s.scheduledAt?.toISOString() ?? null,
      productCount: s._count.products,
      stats: stats[s.id],
    })),
  };
};

export default function ShowsIndex() {
  const { shows, totals, provider } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const order = { live: 0, scheduled: 1, ended: 2 } as Record<string, number>;
  const sorted = [...shows].sort(
    (a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3),
  );

  return (
    <s-page heading="Live shows">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/shows/new")}
      >
        Create show
      </s-button>

      {provider === "demo" && (
        <s-banner tone="info" heading="Demo streaming mode">
          No Mux keys are set, so shows play a sample video. Add your Mux keys
          to stream for real. See <s-link href="/app/setup">Setup</s-link>.
        </s-banner>
      )}

      <s-section heading="All-time results">
        <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
          <Metric label="Viewers" value={totals.views} />
          <Metric label="Product clicks" value={totals.clicks} />
          <Metric label="Add to carts" value={totals.addToCarts} />
        </s-grid>
      </s-section>

      <s-section padding="none" heading="Shows">
        {sorted.length === 0 ? (
          <s-box padding="base">
            <s-stack gap="base" alignItems="center">
              <s-heading>Schedule your first live show</s-heading>
              <s-paragraph>
                Pick a time, attach the products you will feature, and go live
                from OBS or any RTMP app. Shoppers watch and buy without
                leaving your store.
              </s-paragraph>
              <s-button
                variant="primary"
                onClick={() => navigate("/app/shows/new")}
              >
                Create show
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Show</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header>Scheduled</s-table-header>
              <s-table-header format="numeric">Products</s-table-header>
              <s-table-header format="numeric">Viewers</s-table-header>
              <s-table-header format="numeric">Clicks</s-table-header>
              <s-table-header format="numeric">Add to carts</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {sorted.map((show) => (
                <s-table-row key={show.id}>
                  <s-table-cell>
                    <s-link href={`/app/shows/${show.id}`}>{show.title}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={show.status} />
                  </s-table-cell>
                  <s-table-cell>
                    <LocalTime iso={show.scheduledAt} />
                  </s-table-cell>
                  <s-table-cell>{show.productCount}</s-table-cell>
                  <s-table-cell>{show.stats.views}</s-table-cell>
                  <s-table-cell>{show.stats.clicks}</s-table-cell>
                  <s-table-cell>{show.stats.addToCarts}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value.toLocaleString()}</s-heading>
      </s-stack>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
