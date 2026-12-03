import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";

type OverlayElement = HTMLElement & { hideOverlay?: () => void };

export const DELETE_MODAL_ID = "delete-video-modal";

/**
 * Confirmation dialog for deleting one or more videos. Open it with a button
 * that has commandFor={DELETE_MODAL_ID} command="--show".
 * Pass redirectTo when the current page won't exist after the delete.
 */
export function DeleteVideoModal({
  videos,
  redirectTo,
  onDeleted,
}: {
  videos: { id: string; title: string }[];
  redirectTo?: "/app/videos";
  onDeleted?: () => void;
}) {
  const fetcher = useFetcher();
  const deleting = fetcher.state !== "idle";
  const wasDeleting = useRef(false);

  // Close the dialog once the delete has finished.
  useEffect(() => {
    if (wasDeleting.current && !deleting) {
      (document.getElementById(DELETE_MODAL_ID) as OverlayElement | null)?.hideOverlay?.();
      onDeleted?.();
    }
    wasDeleting.current = deleting;
  }, [deleting, onDeleted]);

  const confirm = () => {
    if (!videos.length) return;
    fetcher.submit(
      {
        intent: "bulk",
        op: "delete",
        ids: JSON.stringify(videos.map((v) => v.id)),
        redirectTo: redirectTo ?? "",
      },
      { method: "post", action: "/app/videos" },
    );
  };

  const many = videos.length > 1;

  return (
    <s-modal id={DELETE_MODAL_ID} heading={many ? `Delete ${videos.length} videos?` : "Delete video?"}>
      <s-stack gap="base">
        <s-paragraph>
          {many ? "These videos" : <s-text type="strong">{videos[0]?.title ?? "This video"}</s-text>}{" "}
          will be removed from your store, along with {many ? "their" : "its"} comments and
          stats. This can&apos;t be undone.
        </s-paragraph>
        <s-paragraph color="subdued">
          The video {many ? "files stay" : "file stays"} in your Shopify files.
        </s-paragraph>
      </s-stack>
      <s-button
        slot="primary-action"
        variant="primary"
        tone="critical"
        onClick={confirm}
        disabled={!videos.length}
        {...(deleting ? { loading: true } : {})}
      >
        {many ? `Delete ${videos.length} videos` : "Delete video"}
      </s-button>
      <s-button
        slot="secondary-actions"
        commandFor={DELETE_MODAL_ID}
        command="--hide"
        disabled={deleting}
      >
        Cancel
      </s-button>
    </s-modal>
  );
}
