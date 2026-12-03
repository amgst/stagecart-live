import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import type { ShopImage } from "../lib/video.server";

type ImagesResponse = { images: ShopImage[]; nextCursor: string | null; error?: string };

const FILES_URL = "shopify://admin/content/files";

/** Lets the merchant pick one of their Shopify images as the video's cover. */
export function ImagePicker({
  onPick,
  currentUrl = null,
  pendingUrl = null,
}: {
  onPick: (url: string) => void;
  currentUrl?: string | null;
  pendingUrl?: string | null;
}) {
  const library = useFetcher<ImagesResponse>();
  const [images, setImages] = useState<ShopImage[]>([]);
  const loading = library.state !== "idle";

  useEffect(() => {
    if (library.state === "idle" && !library.data) library.load("/app/images");
  }, [library]);

  useEffect(() => {
    if (!library.data) return;
    const page = library.data.images;
    setImages((prev) => {
      const seen = new Set(prev.map((v) => v.id));
      return [...prev, ...page.filter((v) => !seen.has(v.id))];
    });
  }, [library.data]);

  const refresh = () => {
    setImages([]);
    library.load("/app/images");
  };

  return (
    <s-stack gap="base">
      <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
        <s-stack gap="small-200">
          <s-heading>Choose a cover image</s-heading>
          <s-text color="subdued">
            A tall image (9:16) looks best. Images you upload in Content › Files appear here.
          </s-text>
        </s-stack>
        <s-stack direction="inline" gap="small">
          <s-button href={FILES_URL} target="_blank" icon="upload">
            Upload image
          </s-button>
          <s-button
            onClick={refresh}
            icon="refresh"
            accessibilityLabel="Refresh images"
            {...(loading ? { loading: true } : {})}
          />
        </s-stack>
      </s-grid>

      {library.data?.error && <s-banner tone="warning">{library.data.error}</s-banner>}

      {loading && images.length === 0 ? (
        <s-box padding="large">
          <s-stack alignItems="center">
            <s-spinner accessibilityLabel="Loading your images" />
          </s-stack>
        </s-box>
      ) : images.length === 0 ? (
        <s-box padding="base" background="subdued" borderRadius="base">
          <s-text>No images yet. Upload one, then click refresh.</s-text>
        </s-box>
      ) : (
        <s-grid gridTemplateColumns="repeat(auto-fill, minmax(110px, 1fr))" gap="small">
          {images.map((img) => {
            const selected = img.url === currentUrl;
            return (
              <s-clickable
                key={img.id}
                accessibilityLabel={selected ? "Current cover" : `Use ${img.alt || "this image"} as the cover`}
                border={selected ? "base strong" : "base"}
                borderRadius="base"
                padding="small-300"
                disabled={pendingUrl !== null || selected}
                {...(img.url === pendingUrl ? { loading: true } : {})}
                onClick={() => onPick(img.url)}
              >
                <s-image
                  src={img.url}
                  alt=""
                  aspectRatio="3/4"
                  objectFit="cover"
                  inlineSize="fill"
                  borderRadius="base"
                  loading="lazy"
                />
              </s-clickable>
            );
          })}
        </s-grid>
      )}

      {library.data?.nextCursor && (
        <s-stack alignItems="center">
          <s-button
            onClick={() =>
              library.load(`/app/images?after=${encodeURIComponent(library.data!.nextCursor!)}`)
            }
            {...(loading ? { loading: true } : {})}
          >
            Show more images
          </s-button>
        </s-stack>
      )}
    </s-stack>
  );
}
