import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { statsForShows, emptyStats } from "../lib/shows.server";
import { StatusBadge } from "../components/LocalTime";
import { DeleteVideoModal, DELETE_MODAL_ID } from "../components/DeleteVideoModal";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shows = await db.show.findMany({
    where: { shop: session.shop },
    orderBy: { createdAt: "desc" },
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
    totals,
    shows: shows.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      posterUrl: s.posterUrl,
      hasVideo: Boolean(s.playbackUrl) && s.provider === "video",
      productCount: s._count.products,
      stats: stats[s.id],
    })),
  };
};

export default function VideosIndex() {
  const { shows, totals } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const [toDelete, setToDelete] = useState<{ id: string; title: string } | null>(null);
  const order = { published: 0, live: 0, draft: 1 } as Record<string, number>;
  const sorted = [...shows].sort(
    (a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2),
  );

  return (
    <s-page heading="Shoppable videos">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/shows/new")}
      >
        Add video
      </s-button>

      <s-section heading="All-time results">
        <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
          <Metric label="Viewers" value={totals.views} />
          <Metric label="Product clicks" value={totals.clicks} />
          <Metric label="Add to carts" value={totals.addToCarts} />
        </s-grid>
      </s-section>

      <s-section padding="none" heading="Videos">
        {sorted.length === 0 ? (
          <s-box padding="base">
            <s-stack gap="base" alignItems="center">
              <s-heading>Add your first shoppable video</s-heading>
              <s-paragraph>
                Choose a video from your Shopify files, attach the products it
                shows, and publish it. Shoppers watch and add to cart without
                leaving your store.
              </s-paragraph>
              <s-button
                variant="primary"
                onClick={() => navigate("/app/shows/new")}
              >
                Add video
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Video</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header format="numeric">Products</s-table-header>
              <s-table-header format="numeric">Viewers</s-table-header>
              <s-table-header format="numeric">Clicks</s-table-header>
              <s-table-header format="numeric">Add to carts</s-table-header>
              <s-table-header>
                <s-text accessibilityVisibility="exclusive">Actions</s-text>
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {sorted.map((show) => (
                <s-table-row key={show.id}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-thumbnail
                        src={show.posterUrl ?? undefined}
                        alt=""
                        size="small"
                      />
                      <s-link href={`/app/shows/${show.id}`}>{show.title}</s-link>
                      {!show.hasVideo && <s-text color="subdued">No video yet</s-text>}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <StatusBadge status={show.status} />
                  </s-table-cell>
                  <s-table-cell>{show.productCount}</s-table-cell>
                  <s-table-cell>{show.stats.views}</s-table-cell>
                  <s-table-cell>{show.stats.clicks}</s-table-cell>
                  <s-table-cell>{show.stats.addToCarts}</s-table-cell>
                  <s-table-cell>
                    <s-button
                      variant="tertiary"
                      tone="critical"
                      icon="delete"
                      accessibilityLabel={`Delete ${show.title}`}
                      commandFor={DELETE_MODAL_ID}
                      command="--show"
                      onClick={() => setToDelete({ id: show.id, title: show.title })}
                    />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <DeleteVideoModal video={toDelete} />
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
