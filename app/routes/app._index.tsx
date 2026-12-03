import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { displayStatus } from "../lib/shows.server";
import { upgradeOutdatedVideos } from "../lib/upgrade.server";
import { DailyChart, type Day } from "../components/DailyChart";

const RANGES = [7, 30, 90];
const DAY_MS = 86_400_000;

type Totals = { views: number; clicks: number; addToCarts: number };
const zero = (): Totals => ({ views: 0, clicks: 0, addToCarts: 0 });

function add(t: Totals, type: string, n: number) {
  if (type === "view") t.views += n;
  else if (type === "product_click") t.clicks += n;
  else if (type === "add_to_cart") t.addToCarts += n;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  await upgradeOutdatedVideos(admin.graphql, shop);

  const asked = Number(new URL(request.url).searchParams.get("range"));
  const range = RANGES.includes(asked) ? asked : 30;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const from = new Date(today.getTime() - (range - 1) * DAY_MS);
  const prevFrom = new Date(from.getTime() - range * DAY_MS);

  const [shows, playlistCount, daily, perShow, anyView] = await Promise.all([
    db.show.findMany({
      where: { shop },
      select: {
        id: true,
        title: true,
        status: true,
        publishAt: true,
        posterUrl: true,
        coverUrl: true,
        _count: { select: { products: true } },
      },
    }),
    db.playlist.count({ where: { shop } }),
    // Event counts per day and type, for this period and the one before it.
    db.$queryRaw<{ day: string; type: string; n: number }[]>`
      SELECT to_char(date_trunc('day', e."createdAt"), 'YYYY-MM-DD') AS day,
             e."type" AS type,
             COUNT(*)::int AS n
      FROM "ShowEvent" e
      JOIN "Show" s ON s."id" = e."showId"
      WHERE s."shop" = ${shop} AND e."createdAt" >= ${prevFrom}
      GROUP BY 1, 2`,
    db.showEvent.groupBy({
      by: ["showId", "type"],
      where: { show: { shop }, createdAt: { gte: from } },
      _count: { _all: true },
    }),
    db.showEvent.findFirst({ where: { show: { shop }, type: "view" }, select: { id: true } }),
  ]);

  // Daily series for the chart, with empty days filled in.
  const fromKey = from.toISOString().slice(0, 10);
  const byDay = new Map<string, Totals>();
  const current = zero();
  const previous = zero();
  for (const row of daily) {
    const n = Number(row.n);
    if (row.day >= fromKey) {
      add(current, row.type, n);
      const t = byDay.get(row.day) ?? zero();
      add(t, row.type, n);
      byDay.set(row.day, t);
    } else {
      add(previous, row.type, n);
    }
  }
  const days: Day[] = Array.from({ length: range }, (_, i) => {
    const date = new Date(from.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    const t = byDay.get(date) ?? zero();
    return { date, views: t.views, addToCarts: t.addToCarts };
  });

  // Top videos this period.
  const statsByShow = new Map<string, Totals>();
  for (const row of perShow) {
    const t = statsByShow.get(row.showId) ?? zero();
    add(t, row.type, row._count._all);
    statsByShow.set(row.showId, t);
  }
  const top = shows
    .map((s) => ({
      id: s.id,
      title: s.title,
      posterUrl: s.coverUrl || s.posterUrl,
      ...(statsByShow.get(s.id) ?? zero()),
    }))
    .filter((s) => s.views > 0 || s.addToCarts > 0)
    .sort((a, b) => b.addToCarts - a.addToCarts || b.views - a.views)
    .slice(0, 5);

  const library = { published: 0, scheduled: 0, draft: 0 };
  for (const s of shows) {
    const status = displayStatus(s);
    if (status === "published" || status === "scheduled" || status === "draft") library[status] += 1;
  }

  const steps = [
    { id: "video", done: shows.length > 0 },
    { id: "products", done: shows.some((s) => s._count.products > 0) },
    { id: "publish", done: library.published + library.scheduled > 0 },
    { id: "theme", done: Boolean(anyView) },
  ];

  return {
    shop,
    range,
    current,
    previous,
    days,
    top,
    library: { ...library, total: shows.length, playlists: playlistCount },
    steps,
  };
};

type Data = ReturnType<typeof useLoaderData<typeof loader>>;

const STEP_TEXT: Record<string, { title: string; body: string; action: string; href: string }> = {
  video: {
    title: "Add your first video",
    body: "Pick a video from your Shopify files. Short, vertical clips work best.",
    action: "Add video",
    href: "/app/shows/new",
  },
  products: {
    title: "Tag the products in it",
    body: "Shoppers can add them to the cart without leaving the video.",
    action: "Open videos",
    href: "/app/videos",
  },
  publish: {
    title: "Publish a video",
    body: "Publish now or schedule it for later.",
    action: "Open videos",
    href: "/app/videos",
  },
  theme: {
    title: "Show videos on your store",
    body: "Add a video strip, slider or feed in the theme editor. This step completes when your first shopper watches.",
    action: "See how",
    href: "/app/setup",
  },
};

const compact = (n: number) =>
  n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : n.toLocaleString("en-US");
const rate = (views: number, carts: number) => (views ? (carts / views) * 100 : 0);

export default function Dashboard() {
  const data = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const doneCount = data.steps.filter((s) => s.done).length;
  const setupDone = doneCount === data.steps.length;
  const { current, previous, range } = data;

  return (
    <s-page heading="Dashboard">
      <s-button slot="primary-action" variant="primary" onClick={() => navigate("/app/shows/new")}>
        Add video
      </s-button>
      <s-button slot="secondary-actions" href={`https://${data.shop}`} target="_blank">
        View store
      </s-button>
      <s-button slot="secondary-actions" href="shopify://admin/themes/current/editor" target="_blank">
        Customize theme
      </s-button>

      {!setupDone && <SetupGuide steps={data.steps} done={doneCount} />}

      <s-section>
        <s-stack gap="base">
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
            <s-stack gap="small-300">
              <s-heading>Performance</s-heading>
              <s-text color="subdued">Compared with the previous {range} days</s-text>
            </s-stack>
            <s-select
              label="Date range"
              labelAccessibilityVisibility="exclusive"
              value={String(range)}
              onChange={(e: Event) =>
                navigate(`?range=${(e.currentTarget as HTMLSelectElement).value}`, {
                  preventScrollReset: true,
                })
              }
            >
              <s-option value="7">Last 7 days</s-option>
              <s-option value="30">Last 30 days</s-option>
              <s-option value="90">Last 90 days</s-option>
            </s-select>
          </s-grid>

          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
            <StatTile label="Viewers" value={compact(current.views)} change={pctChange(current.views, previous.views)} />
            <StatTile label="Product clicks" value={compact(current.clicks)} change={pctChange(current.clicks, previous.clicks)} />
            <StatTile label="Add to carts" value={compact(current.addToCarts)} change={pctChange(current.addToCarts, previous.addToCarts)} />
            <StatTile
              label="Conversion"
              value={`${rate(current.views, current.addToCarts).toFixed(1)}%`}
              change={
                previous.views
                  ? {
                      value: rate(current.views, current.addToCarts) - rate(previous.views, previous.addToCarts),
                      unit: "pts",
                    }
                  : null
              }
            />
          </s-grid>

          <s-stack gap="small-300">
            <s-text type="strong">Viewers per day</s-text>
            <DailyChart days={data.days} />
          </s-stack>
        </s-stack>
      </s-section>

      <TopVideos top={data.top} range={range} />

      <s-section slot="aside" heading="Your videos">
        <s-stack gap="small">
          <LibraryRow label="Published" value={data.library.published} tone="success" />
          <LibraryRow label="Scheduled" value={data.library.scheduled} tone="warning" />
          <LibraryRow label="Drafts" value={data.library.draft} tone="info" />
          <s-divider />
          <LibraryRow label="Playlists" value={data.library.playlists} />
          <s-stack direction="inline" gap="small">
            <s-button onClick={() => navigate("/app/videos")}>Manage videos</s-button>
            <s-button variant="tertiary" onClick={() => navigate("/app/playlists")}>
              Playlists
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Tips to sell more">
        <s-unordered-list>
          <s-list-item>Keep videos short and vertical, around 15–45 seconds.</s-list-item>
          <s-list-item>Set when each product pops up, so it appears as it&apos;s shown.</s-list-item>
          <s-list-item>Put your best video first with Move up in the Videos page ⋯ menu.</s-list-item>
          <s-list-item>Add a strip to product pages, filtered to that product.</s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section slot="aside" heading="Need help?">
        <s-stack gap="small">
          <s-paragraph color="subdued">
            Step-by-step instructions for adding videos to your theme.
          </s-paragraph>
          <s-link href="/app/setup">Open the setup guide</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}

function SetupGuide({ steps, done }: { steps: Data["steps"]; done: number }) {
  const navigate = useNavigate();
  const next = steps.find((s) => !s.done)?.id;
  return (
    <s-section>
      <s-stack gap="base">
        <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
          <s-stack gap="small-300">
            <s-heading>Get started with Stagecart</s-heading>
            <s-text color="subdued">
              {done} of {steps.length} steps done
            </s-text>
          </s-stack>
        </s-grid>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={done}
          style={{ height: 6, borderRadius: 3, background: "#e3e3e3", overflow: "hidden" }}
        >
          <div
            style={{
              width: `${(done / steps.length) * 100}%`,
              height: "100%",
              borderRadius: 3,
              background: "#303030",
              transition: "width 0.3s",
            }}
          />
        </div>
        <s-stack gap="small">
          {steps.map((step) => {
            const text = STEP_TEXT[step.id];
            const isNext = step.id === next;
            return (
              <s-box
                key={step.id}
                padding="small"
                borderRadius="base"
                background={isNext ? "subdued" : "transparent"}
              >
                <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
                  <s-icon
                    type={step.done ? "check-circle-filled" : "circle-dashed"}
                    tone={step.done ? "success" : "neutral"}
                  />
                  <s-stack gap="small-300">
                    <s-text type={isNext ? "strong" : "generic"} color={step.done ? "subdued" : "base"}>
                      {text.title}
                    </s-text>
                    {isNext && <s-text color="subdued">{text.body}</s-text>}
                  </s-stack>
                  {isNext ? (
                    <s-button variant="primary" onClick={() => navigate(text.href)}>
                      {text.action}
                    </s-button>
                  ) : (
                    <span />
                  )}
                </s-grid>
              </s-box>
            );
          })}
        </s-stack>
      </s-stack>
    </s-section>
  );
}

type Change = { value: number; unit: "%" | "pts" } | null;

function pctChange(cur: number, prev: number): Change {
  if (!prev) return null;
  return { value: ((cur - prev) / prev) * 100, unit: "%" };
}

function StatTile({ label, value, change }: { label: string; value: string; change: Change }) {
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        <ChangeLine change={change} />
      </s-stack>
    </s-box>
  );
}

/** Direction carries the color, and an arrow plus text say it too. Up is good for every metric here. */
function ChangeLine({ change }: { change: Change }) {
  if (!change) return <s-text color="subdued">No earlier data</s-text>;
  const rounded = Math.round(change.value * 10) / 10;
  if (rounded === 0) return <s-text color="subdued">No change</s-text>;
  const up = rounded > 0;
  const amount = change.unit === "%" ? `${Math.abs(Math.round(rounded))}%` : `${Math.abs(rounded).toFixed(1)} pts`;
  return (
    <s-stack direction="inline" gap="small-300" alignItems="center">
      <s-icon type={up ? "arrow-up" : "arrow-down"} tone={up ? "success" : "critical"} size="small" />
      <s-text tone={up ? "success" : "critical"}>
        {up ? "Up" : "Down"} {amount}
      </s-text>
    </s-stack>
  );
}

function TopVideos({ top, range }: { top: Data["top"]; range: number }) {
  return (
    <s-section heading={`Top videos, last ${range} days`} padding="none">
      {top.length === 0 ? (
        <s-box padding="base">
          <s-paragraph color="subdued">
            Once shoppers watch your videos, the best-selling ones show up here.
          </s-paragraph>
        </s-box>
      ) : (
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Video</s-table-header>
            <s-table-header format="numeric">Viewers</s-table-header>
            <s-table-header format="numeric">Clicks</s-table-header>
            <s-table-header format="numeric">Add to carts</s-table-header>
            <s-table-header format="numeric">Conversion</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {top.map((v) => (
              <s-table-row key={v.id}>
                <s-table-cell>
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-thumbnail src={v.posterUrl ?? undefined} alt="" size="small" />
                    <s-link href={`/app/shows/${v.id}`}>{v.title}</s-link>
                  </s-stack>
                </s-table-cell>
                <s-table-cell>{v.views.toLocaleString("en-US")}</s-table-cell>
                <s-table-cell>{v.clicks.toLocaleString("en-US")}</s-table-cell>
                <s-table-cell>{v.addToCarts.toLocaleString("en-US")}</s-table-cell>
                <s-table-cell>{v.views ? `${rate(v.views, v.addToCarts).toFixed(1)}%` : "—"}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      )}
    </s-section>
  );
}

function LibraryRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "success" | "warning" | "info";
}) {
  return (
    <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
      {tone ? <s-badge tone={tone}>{label}</s-badge> : <s-text>{label}</s-text>}
      <s-text type="strong">{value}</s-text>
    </s-grid>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
