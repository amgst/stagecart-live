import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export type Day = { date: string; views: number; addToCarts: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-03" → "Dec 3". Fixed English names so server and browser render the same. */
export function shortDate(iso: string) {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

const BAR = "#257de0"; // validated single-series hue (passes contrast on white)
const GRID = "#e3e3e3";
const INK = "#616161";
const HEIGHT = 220;
const M = { top: 12, right: 8, bottom: 28, left: 40 };

/** Rounds up to a clean axis maximum: 4 → 4, 13 → 15, 230 → 250. */
function niceStep(max: number) {
  const raw = Math.max(1, max) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  return Math.max(1, Math.ceil(step));
}

const fmt = (n: number) =>
  n >= 10_000 ? `${Math.round(n / 1000)}K` : n.toLocaleString("en-US");

/** A column with a 4px rounded top, square at the baseline. */
function columnPath(x: number, y: number, w: number, h: number) {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Viewers per day, one column per day, with a hover tooltip and a table view. */
export function DailyChart({ days }: { days: Day[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(280, node.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const total = days.reduce((n, d) => n + d.views, 0);
  const step = niceStep(Math.max(...days.map((d) => d.views), 0));
  const max = step * 4;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const slot = innerW / Math.max(days.length, 1);
  const barW = Math.max(2, Math.min(24, slot - 2)); // 2px surface gap between columns
  const y = (v: number) => M.top + innerH - (v / max) * innerH;
  const labelEvery = Math.ceil(days.length / 7);

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    setActive((i) => Math.min(days.length - 1, Math.max(0, (i ?? (dir > 0 ? -1 : days.length)) + dir)));
  };

  const tip = active !== null ? days[active] : null;
  const tipX = active !== null ? M.left + slot * active + slot / 2 : 0;

  return (
    <s-stack gap="small">
      {asTable ? (
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Day</s-table-header>
            <s-table-header format="numeric">Viewers</s-table-header>
            <s-table-header format="numeric">Add to carts</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {[...days].reverse().map((d) => (
              <s-table-row key={d.date}>
                <s-table-cell>{shortDate(d.date)}</s-table-cell>
                <s-table-cell>{d.views.toLocaleString("en-US")}</s-table-cell>
                <s-table-cell>{d.addToCarts.toLocaleString("en-US")}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      ) : (
        <div ref={box} style={{ position: "relative", width: "100%" }}>
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={`Viewers per day: ${total.toLocaleString("en-US")} in total. Use the left and right arrow keys to read each day.`}
            tabIndex={0}
            onKeyDown={onKey}
            onBlur={() => setActive(null)}
            style={{ display: "block", outline: "none", fontFamily: "inherit" }}
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <g key={i}>
                <line x1={M.left} x2={width - M.right} y1={y(step * i)} y2={y(step * i)} stroke={GRID} strokeWidth={1} />
                <text x={M.left - 8} y={y(step * i)} dy="0.32em" textAnchor="end" fontSize={12} fill={INK}>
                  {fmt(step * i)}
                </text>
              </g>
            ))}
            {days.map((d, i) => {
              const x = M.left + slot * i + (slot - barW) / 2;
              const top = y(d.views);
              return (
                <g key={d.date}>
                  <path
                    d={columnPath(x, top, barW, M.top + innerH - top)}
                    fill={BAR}
                    opacity={active === null || active === i ? 1 : 0.45}
                  />
                  {i % labelEvery === 0 && (
                    <text x={M.left + slot * i + slot / 2} y={HEIGHT - 8} textAnchor="middle" fontSize={12} fill={INK}>
                      {shortDate(d.date)}
                    </text>
                  )}
                  {/* Hit target: the whole day's slot, taller and wider than the column. */}
                  <rect
                    x={M.left + slot * i}
                    y={M.top}
                    width={slot}
                    height={innerH}
                    fill="transparent"
                    onMouseEnter={() => setActive(i)}
                    onMouseLeave={() => setActive(null)}
                  />
                </g>
              );
            })}
          </svg>

          {tip && (
            <div
              role="status"
              style={{
                position: "absolute",
                left: Math.min(Math.max(tipX, 80), width - 80),
                top: 0,
                transform: "translate(-50%, -100%)",
                background: "#fff",
                border: "1px solid #e3e3e3",
                borderRadius: 8,
                boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
                padding: "8px 10px",
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: "nowrap",
                pointerEvents: "none",
                color: "#303030",
              }}
            >
              <div style={{ fontWeight: 600 }}>{shortDate(tip.date)}</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: BAR, display: "inline-block" }} />
                {tip.views.toLocaleString("en-US")} viewers
              </div>
              <div style={{ color: INK }}>{tip.addToCarts.toLocaleString("en-US")} add to carts</div>
            </div>
          )}

          {total === 0 && (
            <div
              style={{
                position: "absolute",
                inset: `${M.top}px ${M.right}px ${M.bottom}px ${M.left}px`,
                display: "grid",
                placeItems: "center",
                color: INK,
                fontSize: 13,
                pointerEvents: "none",
              }}
            >
              No viewers in this period yet
            </div>
          )}
        </div>
      )}
      <s-stack direction="inline">
        <s-button variant="tertiary" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "View as chart" : "View as table"}
        </s-button>
      </s-stack>
    </s-stack>
  );
}
