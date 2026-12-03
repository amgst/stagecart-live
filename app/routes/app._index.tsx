import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { redirect, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { deleteStream } from "../lib/streaming.server";
import { upgradeVideoSources } from "../lib/video.server";
import {
  displayStatus,
  emptyStats,
  statsForShows,
  storefrontOrder,
} from "../lib/shows.server";
import { StatusBadge } from "../components/LocalTime";
import { DeleteVideoModal, DELETE_MODAL_ID } from "../components/DeleteVideoModal";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  // One-time upgrade of videos added before previews and adaptive streaming.
  const outdated = await db.show.findMany({
    where: { shop: session.shop, provider: "video", playbackUrl: { not: null }, previewUrl: null },
    select: { id: true, playbackUrl: true },
  });
  if (outdated.length) {
    try {
      await upgradeVideoSources(
        admin.graphql,
        outdated.map((s) => ({ id: s.id, playbackUrl: s.playbackUrl! })),
        (id, data) => db.show.update({ where: { id }, data }),
      );
    } catch (err) {
      console.error("Could not upgrade video sources", err);
    }
  }

  const shows = await db.show.findMany({
    where: { shop: session.shop },
    orderBy: storefrontOrder,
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
      status: displayStatus(s),
      posterUrl: s.coverUrl || s.posterUrl,
      hasVideo: Boolean(s.playbackUrl) && s.provider === "video",
      toggleable: s.provider === "video" && (s.status === "draft" || s.status === "published"),
      productCount: s._count.products,
      stats: stats[s.id],
    })),
  };
};

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

/** Rewrites positions 0..n in the given order. */
async function savePositions(ids: string[]) {
  await db.$transaction(
    ids.map((id, position) => db.show.update({ where: { id }, data: { position } })),
  );
}

async function orderedIds(shop: string) {
  const rows = await db.show.findMany({
    where: { shop },
    orderBy: storefrontOrder,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = str(form.get("intent"));

  if (intent === "move") {
    const id = str(form.get("id"));
    const dir = str(form.get("dir"));
    const ids = await orderedIds(shop);
    const from = ids.indexOf(id);
    if (from === -1) return { error: "Video not found" };
    const to =
      dir === "top" ? 0 : dir === "up" ? Math.max(0, from - 1) : Math.min(ids.length - 1, from + 1);
    ids.splice(to, 0, ...ids.splice(from, 1));
    await savePositions(ids);
    return { ok: "Order updated" };
  }

  if (intent === "duplicate") {
    const source = await db.show.findFirst({
      where: { id: str(form.get("id")), shop },
      include: { products: true, playlists: true },
    });
    if (!source) return { error: "Video not found" };
    const copy = await db.show.create({
      data: {
        shop,
        title: `${source.title} (copy)`.slice(0, 120),
        description: source.description,
        status: "draft",
        provider: "video",
        playbackUrl: source.provider === "video" ? source.playbackUrl : null,
        previewUrl: source.provider === "video" ? source.previewUrl : null,
        hlsUrl: source.provider === "video" ? source.hlsUrl : null,
        posterUrl: source.posterUrl,
        coverUrl: source.coverUrl,
        buttonText: source.buttonText,
        pinnedProductId: source.pinnedProductId,
        products: {
          create: source.products.map((p) => ({
            productId: p.productId,
            handle: p.handle,
            title: p.title,
            imageUrl: p.imageUrl,
            price: p.price,
            position: p.position,
            showAt: p.showAt,
          })),
        },
        playlists: {
          create: source.playlists.map((p) => ({ playlistId: p.playlistId })),
        },
      },
    });
    // Put the copy right after the original.
    const ids = (await orderedIds(shop)).filter((id) => id !== copy.id);
    ids.splice(ids.indexOf(source.id) + 1, 0, copy.id);
    await savePositions(ids);
    return { ok: "Duplicated as a draft" };
  }

  if (intent === "bulk") {
    const op = str(form.get("op"));
    let ids: string[] = [];
    try {
      ids = (JSON.parse(str(form.get("ids"))) as unknown[]).filter(
        (v): v is string => typeof v === "string",
      );
    } catch {
      return { error: "Nothing selected" };
    }
    const where = { shop, id: { in: ids } };
    const plural = (n: number) => `${n} video${n === 1 ? "" : "s"}`;

    if (op === "publish") {
      const ready = { ...where, provider: "video", playbackUrl: { not: null } };
      await db.show.updateMany({
        where: { ...ready, startedAt: null },
        data: { startedAt: new Date() },
      });
      const { count } = await db.show.updateMany({
        where: ready,
        data: { status: "published", publishAt: null },
      });
      const skipped = ids.length - count;
      return {
        ok: `Published ${plural(count)}${skipped ? ` (${skipped} without a video skipped)` : ""}`,
      };
    }
    if (op === "unpublish") {
      const { count } = await db.show.updateMany({
        where: { ...where, status: "published" },
        data: { status: "draft", publishAt: null },
      });
      return { ok: `Unpublished ${plural(count)}` };
    }
    if (op === "delete") {
      const shows = await db.show.findMany({
        where,
        select: { provider: true, providerStreamId: true },
      });
      for (const s of shows) await deleteStream(s.provider, s.providerStreamId);
      const { count } = await db.show.deleteMany({ where });
      if (str(form.get("redirectTo")) === "/app") return redirect("/app");
      return { ok: `Deleted ${plural(count)}` };
    }
  }

  throw new Response("Unknown intent", { status: 400 });
};

type Filter = "all" | "published" | "scheduled" | "draft";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "published", label: "Published" },
  { id: "scheduled", label: "Scheduled" },
  { id: "draft", label: "Drafts" },
];

type Row = ReturnType<typeof useLoaderData<typeof loader>>["shows"][number];
type Result = { ok?: string; error?: string };

/** Shows the action's result message as a toast. */
function useResultToast(state: string, data: Result | undefined) {
  const shopify = useAppBridge();
  useEffect(() => {
    if (state !== "idle" || !data) return;
    if (data.error) shopify.toast.show(data.error, { isError: true });
    else if (data.ok) shopify.toast.show(data.ok);
  }, [state, data, shopify]);
}

export default function VideosIndex() {
  const { shows, totals } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const bulk = useFetcher<Result>();
  useResultToast(bulk.state, bulk.data);

  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<{ id: string; title: string }[]>([]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: shows.length, published: 0, scheduled: 0, draft: 0 };
    for (const s of shows) {
      if (s.status === "published" || s.status === "scheduled" || s.status === "draft") {
        c[s.status] += 1;
      }
    }
    return c;
  }, [shows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return shows.filter(
      (s) =>
        (filter === "all" || s.status === filter) &&
        (!q || s.title.toLowerCase().includes(q)),
    );
  }, [shows, filter, query]);

  // Drop selections that left the list (deleted or filtered out).
  const visibleKey = visible.map((s) => s.id).join(",");
  useEffect(() => {
    const ids = new Set(visibleKey.split(","));
    setSelected((prev) => prev.filter((id) => ids.has(id)));
  }, [visibleKey]);

  const allSelected = visible.length > 0 && selected.length === visible.length;
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));
  const runBulk = (op: "publish" | "unpublish") =>
    bulk.submit({ intent: "bulk", op, ids: JSON.stringify(selected) }, { method: "post" });
  const clearSelection = useCallback(() => setSelected([]), []);

  // Reordering only makes sense on the full, unfiltered list.
  const canReorder = filter === "all" && !query.trim();

  return (
    <s-page heading="Shoppable videos">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => navigate("/app/shows/new")}
      >
        Add video
      </s-button>
      <s-button slot="secondary-actions" onClick={() => navigate("/app/playlists")}>
        Playlists
      </s-button>

      <s-section heading="All-time results">
        <s-grid gridTemplateColumns="1fr 1fr 1fr 1fr" gap="base">
          <Metric label="Viewers" value={totals.views.toLocaleString()} />
          <Metric label="Product clicks" value={totals.clicks.toLocaleString()} />
          <Metric label="Add to carts" value={totals.addToCarts.toLocaleString()} />
          <Metric label="Conversion" value={conversion(totals.views, totals.addToCarts)} />
        </s-grid>
      </s-section>

      <s-section padding="none" heading="Videos">
        {shows.length === 0 ? (
          <s-box padding="base">
            <s-stack gap="base" alignItems="center">
              <s-heading>Add your first shoppable video</s-heading>
              <s-paragraph>
                Choose a video from your Shopify files, attach the products it
                shows, and publish it. Shoppers watch and add to cart without
                leaving your store.
              </s-paragraph>
              <s-button variant="primary" onClick={() => navigate("/app/shows/new")}>
                Add video
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <>
            <s-box padding="base">
              <s-stack gap="base">
                <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="center">
                  <s-stack direction="inline" gap="small-300">
                    {FILTERS.map((f) => (
                      <s-button
                        key={f.id}
                        variant={filter === f.id ? "secondary" : "tertiary"}
                        onClick={() => setFilter(f.id)}
                      >
                        {counts[f.id] > 0 ? `${f.label} (${counts[f.id]})` : f.label}
                      </s-button>
                    ))}
                  </s-stack>
                  <s-search-field
                    label="Search videos"
                    labelAccessibilityVisibility="exclusive"
                    placeholder="Search by title"
                    value={query}
                    onInput={(e: Event) => setQuery((e.currentTarget as HTMLInputElement).value)}
                  />
                </s-grid>

                {selected.length > 0 && (
                  <s-box padding="small" background="subdued" borderRadius="base">
                    <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
                      <s-text type="strong">{selected.length} selected</s-text>
                      <s-stack direction="inline" gap="small">
                        <s-button onClick={() => runBulk("publish")} disabled={bulk.state !== "idle"}>
                          Publish
                        </s-button>
                        <s-button onClick={() => runBulk("unpublish")} disabled={bulk.state !== "idle"}>
                          Unpublish
                        </s-button>
                        <s-button
                          tone="critical"
                          commandFor={DELETE_MODAL_ID}
                          command="--show"
                          onClick={() =>
                            setToDelete(
                              shows
                                .filter((s) => selected.includes(s.id))
                                .map((s) => ({ id: s.id, title: s.title })),
                            )
                          }
                        >
                          Delete
                        </s-button>
                      </s-stack>
                    </s-grid>
                  </s-box>
                )}
              </s-stack>
            </s-box>

            {visible.length === 0 ? (
              <s-box padding="base">
                <s-text color="subdued">No videos match.</s-text>
              </s-box>
            ) : (
              <s-table>
                <s-table-header-row>
                  <s-table-header>
                    <s-checkbox
                      accessibilityLabel="Select all videos"
                      checked={allSelected}
                      indeterminate={selected.length > 0 && !allSelected}
                      onChange={(e: Event) =>
                        setSelected(
                          (e.currentTarget as HTMLInputElement).checked
                            ? visible.map((s) => s.id)
                            : [],
                        )
                      }
                    />
                  </s-table-header>
                  <s-table-header listSlot="primary">Video</s-table-header>
                  <s-table-header listSlot="inline">Status</s-table-header>
                  <s-table-header format="numeric">Products</s-table-header>
                  <s-table-header format="numeric">Viewers</s-table-header>
                  <s-table-header format="numeric">Add to carts</s-table-header>
                  <s-table-header format="numeric">Conversion</s-table-header>
                  <s-table-header>
                    <s-text accessibilityVisibility="exclusive">Actions</s-text>
                  </s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {visible.map((show, i) => (
                    <VideoRow
                      key={show.id}
                      show={show}
                      selected={selected.includes(show.id)}
                      onSelect={(on) => toggle(show.id, on)}
                      onDelete={() => setToDelete([{ id: show.id, title: show.title }])}
                      canMoveUp={canReorder && i > 0}
                      canMoveDown={canReorder && i < visible.length - 1}
                    />
                  ))}
                </s-table-body>
              </s-table>
            )}
          </>
        )}
      </s-section>

      <DeleteVideoModal videos={toDelete} onDeleted={clearSelection} />
    </s-page>
  );
}

function VideoRow({
  show,
  selected,
  onSelect,
  onDelete,
  canMoveUp,
  canMoveDown,
}: {
  show: Row;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onDelete: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const navigate = useNavigate();
  const fetcher = useFetcher<Result>();
  useResultToast(fetcher.state, fetcher.data);
  const menuId = `video-menu-${show.id}`;

  const move = (dir: "up" | "down" | "top") =>
    fetcher.submit({ intent: "move", id: show.id, dir }, { method: "post" });

  return (
    <s-table-row>
      <s-table-cell>
        <s-checkbox
          accessibilityLabel={`Select ${show.title}`}
          checked={selected}
          onChange={(e: Event) => onSelect((e.currentTarget as HTMLInputElement).checked)}
        />
      </s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-thumbnail src={show.posterUrl ?? undefined} alt="" size="small" />
          <s-link href={`/app/shows/${show.id}`}>{show.title}</s-link>
          {!show.hasVideo && <s-text color="subdued">No video yet</s-text>}
        </s-stack>
      </s-table-cell>
      <s-table-cell>
        <StatusBadge status={show.status} />
      </s-table-cell>
      <s-table-cell>{show.productCount}</s-table-cell>
      <s-table-cell>{show.stats.views.toLocaleString()}</s-table-cell>
      <s-table-cell>{show.stats.addToCarts.toLocaleString()}</s-table-cell>
      <s-table-cell>{conversion(show.stats.views, show.stats.addToCarts)}</s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" gap="small" alignItems="center" justifyContent="end">
          {show.toggleable && <PublishToggle show={show} />}
          <s-button
            variant="tertiary"
            icon="menu-horizontal"
            accessibilityLabel={`More actions for ${show.title}`}
            commandFor={menuId}
            {...(fetcher.state !== "idle" ? { loading: true } : {})}
          />
          <s-menu id={menuId} accessibilityLabel={`Actions for ${show.title}`}>
            <s-button icon="edit" onClick={() => navigate(`/app/shows/${show.id}`)}>
              Edit
            </s-button>
            <s-button
              icon="duplicate"
              onClick={() => fetcher.submit({ intent: "duplicate", id: show.id }, { method: "post" })}
            >
              Duplicate
            </s-button>
            {canMoveUp && (
              <s-button icon="rank-top" onClick={() => move("top")}>
                Move to first
              </s-button>
            )}
            {canMoveUp && (
              <s-button icon="arrow-up" onClick={() => move("up")}>
                Move up
              </s-button>
            )}
            {canMoveDown && (
              <s-button icon="arrow-down" onClick={() => move("down")}>
                Move down
              </s-button>
            )}
            <s-button
              icon="delete"
              tone="critical"
              commandFor={DELETE_MODAL_ID}
              command="--show"
              onClick={onDelete}
            >
              Delete
            </s-button>
          </s-menu>
        </s-stack>
      </s-table-cell>
    </s-table-row>
  );
}

/** Publish / Unpublish straight from the list, without opening the video. */
function PublishToggle({ show }: { show: Row }) {
  const fetcher = useFetcher<Result>();
  useResultToast(fetcher.state, fetcher.data);
  const busy = fetcher.state !== "idle";
  const live = show.status === "published" || show.status === "scheduled";

  const run = (intent: "publish" | "unpublish") =>
    fetcher.submit({ intent }, { method: "post", action: `/app/shows/${show.id}` });

  return live ? (
    <s-button
      onClick={() => run("unpublish")}
      accessibilityLabel={`Unpublish ${show.title}`}
      {...(busy ? { loading: true } : {})}
    >
      Unpublish
    </s-button>
  ) : (
    <s-button
      variant="primary"
      onClick={() => run("publish")}
      disabled={!show.hasVideo}
      accessibilityLabel={`Publish ${show.title}`}
      {...(busy ? { loading: true } : {})}
    >
      Publish
    </s-button>
  );
}

function conversion(views: number, addToCarts: number) {
  if (!views) return "—";
  return `${((addToCarts / views) * 100).toFixed(1)}%`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
      </s-stack>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
