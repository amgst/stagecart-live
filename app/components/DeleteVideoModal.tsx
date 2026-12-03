import { useEffect, useRef } from "react";

type OverlayElement = HTMLElement & { hideOverlay?: () => void };
import { useFetcher } from "react-router";

export const DELETE_MODAL_ID = "delete-video-modal";

/**
 * Confirmation dialog for deleting a video. Open it with a button that has
 * commandFor={DELETE_MODAL_ID} command="--show".
 */
export function DeleteVideoModal({
  video,
}: {
  video: { id: string; title: string } | null;
}) {
  const fetcher = useFetcher();
  const deleting = fetcher.state !== "idle";
  const wasDeleting = useRef(false);

  // Close the dialog once the delete has finished.
  useEffect(() => {
    if (wasDeleting.current && !deleting) (document.getElementById(DELETE_MODAL_ID) as OverlayElement | null)?.hideOverlay?.();
    wasDeleting.current = deleting;
  }, [deleting]);

  const confirm = () => {
    if (!video) return;
    fetcher.submit(
      { intent: "delete" },
      { method: "post", action: `/app/shows/${video.id}` },
    );
  };

  return (
    <s-modal id={DELETE_MODAL_ID} heading="Delete video?">
      <s-stack gap="base">
        <s-paragraph>
          <s-text type="strong">{video?.title ?? "This video"}</s-text> will be
          removed from your store, along with its comments and stats. This
          can&apos;t be undone.
        </s-paragraph>
        <s-paragraph color="subdued">
          The video file stays in your Shopify files.
        </s-paragraph>
      </s-stack>
      <s-button
        slot="primary-action"
        variant="primary"
        tone="critical"
        onClick={confirm}
        disabled={!video}
        {...(deleting ? { loading: true } : {})}
      >
        Delete video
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
