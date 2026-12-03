import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const playlists = await db.playlist.findMany({
    where: { shop: session.shop },
    orderBy: { name: "asc" },
    include: { _count: { select: { shows: true } } },
  });
  return {
    playlists: playlists.map((p) => ({
      id: p.id,
      name: p.name,
      handle: p.handle,
      videoCount: p._count.shows,
    })),
  };
};

/** "Summer sale!" → "summer-sale" */
function toHandle(name: string) {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "playlist"
  );
}

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = str(form.get("intent"));
  const name = str(form.get("name")).trim().slice(0, 60);

  if (intent === "create") {
    if (!name) return { error: "Give the playlist a name." };
    const base = toHandle(name);
    let handle = base;
    for (let n = 2; await db.playlist.findUnique({ where: { shop_handle: { shop, handle } } }); n++) {
      handle = `${base}-${n}`;
    }
    await db.playlist.create({ data: { shop, name, handle } });
    return { ok: `Created “${name}”` };
  }

  const playlist = await db.playlist.findFirst({ where: { id: str(form.get("id")), shop } });
  if (!playlist) return { error: "Playlist not found" };

  if (intent === "rename") {
    if (!name) return { error: "Give the playlist a name." };
    // The handle stays the same, so theme blocks that use it keep working.
    await db.playlist.update({ where: { id: playlist.id }, data: { name } });
    return { ok: "Renamed" };
  }
  if (intent === "delete") {
    await db.playlist.delete({ where: { id: playlist.id } });
    return { ok: `Deleted “${playlist.name}”` };
  }
  throw new Response("Unknown intent", { status: 400 });
};

type Playlist = ReturnType<typeof useLoaderData<typeof loader>>["playlists"][number];

const RENAME_ID = "rename-playlist-modal";
const DELETE_ID = "delete-playlist-modal";

const hide = (id: string) =>
  (document.getElementById(id) as (HTMLElement & { hideOverlay?: () => void }) | null)?.hideOverlay?.();

export default function Playlists() {
  const { playlists } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const [name, setName] = useState("");
  const [active, setActive] = useState<Playlist | null>(null);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    const d = fetcher.data;
    if ("error" in d && d.error) shopify.toast.show(d.error, { isError: true });
    if ("ok" in d && d.ok) {
      shopify.toast.show(d.ok);
      hide(RENAME_ID);
      hide(DELETE_ID);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim()) return;
    fetcher.submit({ intent: "create", name }, { method: "post" });
    setName("");
  };

  const copy = async (handle: string) => {
    try {
      await navigator.clipboard.writeText(handle);
      shopify.toast.show("Handle copied");
    } catch {
      shopify.toast.show("Copy failed; select the text instead", { isError: true });
    }
  };

  return (
    <s-page heading="Playlists">
      <s-link slot="breadcrumb-actions" href="/app/videos">Videos</s-link>

      <s-section heading="New playlist">
        <form onSubmit={create}>
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
            <s-text-field
              label="Name"
              value={name}
              placeholder="Homepage, Summer sale, How-to…"
              maxLength={60}
              onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)}
            />
            <s-button type="submit" variant="primary" disabled={!name.trim() || busy}>
              Create playlist
            </s-button>
          </s-grid>
        </form>
      </s-section>

      <s-section heading="Your playlists" padding="none">
        {playlists.length === 0 ? (
          <s-box padding="base">
            <s-paragraph color="subdued">
              No playlists yet. Create one above, then add videos to it from each
              video&apos;s page.
            </s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header>Handle (for the theme block)</s-table-header>
              <s-table-header format="numeric">Videos</s-table-header>
              <s-table-header>
                <s-text accessibilityVisibility="exclusive">Actions</s-text>
              </s-table-header>
            </s-table-header-row>
            <s-table-body>
              {playlists.map((p) => (
                <s-table-row key={p.id}>
                  <s-table-cell>
                    <s-text type="strong">{p.name}</s-text>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small" alignItems="center">
                      <s-text>{p.handle}</s-text>
                      <s-button
                        variant="tertiary"
                        icon="clipboard"
                        accessibilityLabel={`Copy handle ${p.handle}`}
                        onClick={() => copy(p.handle)}
                      />
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>{p.videoCount}</s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small" justifyContent="end">
                      <s-button
                        variant="tertiary"
                        commandFor={RENAME_ID}
                        command="--show"
                        onClick={() => {
                          setActive(p);
                          setNewName(p.name);
                        }}
                      >
                        Rename
                      </s-button>
                      <s-button
                        variant="tertiary"
                        tone="critical"
                        icon="delete"
                        accessibilityLabel={`Delete ${p.name}`}
                        commandFor={DELETE_ID}
                        command="--show"
                        onClick={() => setActive(p)}
                      />
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section slot="aside" heading="How playlists work">
        <s-stack gap="base">
          <s-paragraph>
            Playlists let different parts of your store show different videos,
            like how-to videos on product pages and new arrivals on the homepage.
          </s-paragraph>
          <s-ordered-list>
            <s-list-item>Create a playlist here.</s-list-item>
            <s-list-item>
              Open a video and tick the playlists it belongs to. A video can be in
              several.
            </s-list-item>
            <s-list-item>
              In the theme editor, open a video feed, slider or strip block and
              enter the playlist&apos;s handle in its Playlist setting.
            </s-list-item>
          </s-ordered-list>
          <s-paragraph color="subdued">
            Videos play in the order on the Videos page. Blocks with no playlist
            show every published video.
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-modal id={RENAME_ID} heading="Rename playlist">
        <s-stack gap="base">
          <s-text-field
            label="Name"
            value={newName}
            maxLength={60}
            onInput={(e: Event) => setNewName((e.currentTarget as HTMLInputElement).value)}
          />
          <s-paragraph color="subdued">
            The handle stays “{active?.handle}”, so your theme blocks keep working.
          </s-paragraph>
        </s-stack>
        <s-button
          slot="primary-action"
          variant="primary"
          disabled={!newName.trim()}
          onClick={() =>
            active && fetcher.submit({ intent: "rename", id: active.id, name: newName }, { method: "post" })
          }
          {...(busy ? { loading: true } : {})}
        >
          Save
        </s-button>
        <s-button slot="secondary-actions" commandFor={RENAME_ID} command="--hide">
          Cancel
        </s-button>
      </s-modal>

      <s-modal id={DELETE_ID} heading="Delete playlist?">
        <s-paragraph>
          <s-text type="strong">{active?.name}</s-text> will be deleted. Its videos
          stay published; theme blocks set to this playlist will show nothing until
          you change their setting.
        </s-paragraph>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          onClick={() => active && fetcher.submit({ intent: "delete", id: active.id }, { method: "post" })}
          {...(busy ? { loading: true } : {})}
        >
          Delete playlist
        </s-button>
        <s-button slot="secondary-actions" commandFor={DELETE_ID} command="--hide">
          Cancel
        </s-button>
      </s-modal>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
