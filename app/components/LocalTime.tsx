import { useEffect, useState } from "react";

/** Formats a date in the merchant's browser time zone (after hydration). */
export function LocalTime({
  iso,
  fallback = "—",
}: {
  iso: string | null | undefined;
  fallback?: string;
}) {
  const [text, setText] = useState<string>("");
  useEffect(() => {
    if (!iso) return;
    setText(
      new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    );
  }, [iso]);
  if (!iso) return <>{fallback}</>;
  return <>{text || " "}</>;
}

export function StatusBadge({ status }: { status: string }) {
  if (status === "live") return <s-badge tone="critical">Live</s-badge>;
  if (status === "ended") return <s-badge tone="neutral">Replay</s-badge>;
  return <s-badge tone="info">Scheduled</s-badge>;
}
