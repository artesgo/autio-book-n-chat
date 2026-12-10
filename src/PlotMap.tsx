import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { newPlot, type Chapter, type PlotEdge, type PlotNode } from "./chapters";

const LANE_W = 240;
const LANE_GAP = 16;
const CARD_INSET = 10;
const CARD_W = LANE_W - CARD_INSET * 2;
const HEADER_H = 52;
const CARD_H = 64; // fallback until a card has been measured

// x of a lane's left edge inside the canvas.
const laneLeft = (index: number) => index * (LANE_W + LANE_GAP);

type Props = {
  chapters: Chapter[];
  edges: PlotEdge[];
  onChange: (chapters: Chapter[], edges: PlotEdge[]) => void;
  onClose: () => void;
};

// The story map: one lane per chapter, draggable sticky notes, strings between
// them. Positions are planning data only; playback never reads this.
export function PlotMap({ chapters, edges, onChange, onClose }: Props) {
  const lanesRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const drag = useRef<{
    id: string;
    startX: number;
    startY: number;
    grab: number;
    moved: boolean;
  } | null>(null);

  // Cards grow with their note, so strings anchor to measured heights.
  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    for (const [id, el] of cardRefs.current) {
      if (el) next[id] = el.offsetHeight;
    }
    setHeights((old) =>
      Object.keys(old).length === Object.keys(next).length &&
      Object.entries(next).every(([id, h]) => old[id] === h)
        ? old
        : next,
    );
  });

  const laneOf = new Map<string, number>();
  const nodeOf = new Map<string, PlotNode>();
  chapters.forEach((chapter, lane) =>
    chapter.plot.forEach((node) => {
      laneOf.set(node.id, lane);
      nodeOf.set(node.id, node);
    }),
  );

  const heightOf = (node: PlotNode) => heights[node.id] ?? CARD_H;
  const laneBody = (chapter: Chapter) =>
    Math.max(
      300,
      chapter.plot.reduce(
        (bottom, node) => Math.max(bottom, node.y + heightOf(node)),
        0,
      ) + 76,
    );
  const bodyHeights = chapters.map(laneBody);
  const mapHeight = HEADER_H + Math.max(300, ...bodyHeights);
  const totalWidth =
    chapters.length * LANE_W + (chapters.length - 1) * LANE_GAP + 80;

  // Pointer position in canvas coordinates, including scroll.
  function at(clientX: number, clientY: number) {
    const el = lanesRef.current!;
    const rect = el.getBoundingClientRect();
    return {
      x: clientX - rect.left + el.scrollLeft,
      y: clientY - rect.top + el.scrollTop,
    };
  }

  function patchNode(id: string, patch: Partial<PlotNode>) {
    onChange(
      chapters.map((chapter) => ({
        ...chapter,
        plot: chapter.plot.map((node) =>
          node.id === id ? { ...node, ...patch } : node,
        ),
      })),
      edges,
    );
  }

  // Move a beat, changing lanes when the pointer crosses into another chapter.
  function moveNode(id: string, lane: number, y: number) {
    const from = laneOf.get(id);
    const node = nodeOf.get(id);
    if (from === undefined || !node) return;
    if (from === lane) {
      if (Math.round(node.y) !== y) patchNode(id, { y });
      return;
    }
    onChange(
      chapters.map((chapter, i) => {
        if (i === from) {
          return { ...chapter, plot: chapter.plot.filter((n) => n.id !== id) };
        }
        if (i === lane)
          return { ...chapter, plot: [...chapter.plot, { ...node, y }] };
        return chapter;
      }),
      edges,
    );
  }

  function addBeat(chapter: Chapter, y?: number) {
    const top =
      y ??
      chapter.plot.reduce(
        (bottom, node) => Math.max(bottom, node.y + heightOf(node) + 12),
        16,
      );
    const node = newPlot("", top);
    onChange(
      chapters.map((c) =>
        c.id === chapter.id ? { ...c, plot: [...c.plot, node] } : c,
      ),
      edges,
    );
    setEditing(node.id);
  }

  // Double-clicking empty lane space drops a beat where the pointer is.
  function addBeatAt(
    e: React.MouseEvent<HTMLDivElement>,
    chapter: Chapter,
  ) {
    if ((e.target as HTMLElement).closest(".plot-card, button")) return;
    const y = Math.max(8, Math.round(at(e.clientX, e.clientY).y - HEADER_H - 8));
    addBeat(chapter, y);
  }

  function removeBeat(id: string) {
    onChange(
      chapters.map((chapter) => ({
        ...chapter,
        plot: chapter.plot.filter((node) => node.id !== id),
      })),
      edges.filter((edge) => edge.from !== id && edge.to !== id),
    );
    setConnectFrom((from) => (from === id ? null : from));
    setEditing((open) => (open === id ? null : open));
  }

  function link(from: string, to: string) {
    if (from === to) return;
    const exists = edges.some(
      (edge) =>
        (edge.from === from && edge.to === to) ||
        (edge.from === to && edge.to === from),
    );
    if (!exists) {
      onChange(chapters, [
        ...edges,
        { id: `edge-${Date.now()}-${edges.length}`, from, to },
      ]);
    }
  }

  function onCardDown(e: React.PointerEvent<HTMLDivElement>, node: PlotNode) {
    // Buttons and the note text handle their own pointer events.
    if ((e.target as HTMLElement).closest("button, input, textarea")) return;
    if (connectFrom) {
      link(connectFrom, node.id);
      setConnectFrom(null);
      return;
    }
    const point = at(e.clientX, e.clientY);
    // Capture on the lanes box so a fast drag does not lose the pointer.
    try {
      lanesRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // A stale pointer id: the drag still works while the pointer stays inside.
    }
    drag.current = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      grab: point.y - HEADER_H - node.y,
      moved: false,
    };
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    if (!current.moved) {
      if (Math.hypot(e.clientX - current.startX, e.clientY - current.startY) < 4)
        return;
      current.moved = true;
    }
    const point = at(e.clientX, e.clientY);
    const lane = Math.min(
      chapters.length - 1,
      Math.max(0, Math.floor(point.x / (LANE_W + LANE_GAP))),
    );
    moveNode(
      current.id,
      lane,
      Math.max(8, Math.round(point.y - HEADER_H - current.grab)),
    );
  }

  function onPointerUp() {
    const current = drag.current;
    drag.current = null;
    if (current && !current.moved) setEditing(current.id);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (connectFrom) setConnectFrom(null);
      else if (editing) setEditing(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [connectFrom, editing, onClose]);

  // Strings follow the cards, so a moved beat drags its strings along.
  const strings = edges.map((edge) => {
    const from = nodeOf.get(edge.from);
    const to = nodeOf.get(edge.to);
    if (!from || !to) return null;
    const fromLane = laneOf.get(edge.from)!;
    const toLane = laneOf.get(edge.to)!;
    const a = {
      x: laneLeft(fromLane) + LANE_W / 2,
      y: HEADER_H + from.y + heightOf(from) / 2,
    };
    const b = {
      x: laneLeft(toLane) + LANE_W / 2,
      y: HEADER_H + to.y + heightOf(to) / 2,
    };
    const sameLane = fromLane === toLane;
    // Leave and enter through the facing card edges so the arrow stays visible.
    const side = Math.sign(b.x - a.x);
    const start = sameLane ? a : { x: a.x + side * (CARD_W / 2), y: a.y };
    const end = sameLane ? b : { x: b.x - side * (CARD_W / 2), y: b.y };
    // Same-lane strings bow out to the right of the cards, or they hide behind them.
    const bow = sameLane
      ? Math.max(start.x, end.x) + CARD_W / 2 + 64
      : (start.x + end.x) / 2;
    return {
      id: edge.id,
      d: `M ${start.x} ${start.y} C ${bow} ${start.y}, ${sameLane ? end.x + CARD_W / 2 + 64 : bow} ${end.y}, ${end.x} ${end.y}`,
    };
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal plot-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Plot map"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>Plot map</h2>
          <button type="button" onClick={onClose} aria-label="Close plot map">
            ×
          </button>
        </div>
        <p className="plot-hint">
          {connectFrom
            ? "Click the beat to connect to. Escape cancels."
            : "Drag a beat to move or relane it. Click it to edit, double-click its lane to add one. Click a string to remove it."}
        </p>
        <div
          className="plot-lanes"
          ref={lanesRef}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (drag.current = null)}
        >
          <div
            className="plot-canvas"
            style={{ width: totalWidth, height: mapHeight }}
          >
            <svg
              className="plot-strings"
              width={totalWidth}
              height={mapHeight}
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="plot-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10 z" fill="currentColor" />
                </marker>
              </defs>
              {strings.map((string) =>
                string ? (
                  <g key={string.id}>
                    <path
                      className="plot-string-hit"
                      d={string.d}
                      onClick={() =>
                        onChange(
                          chapters,
                          edges.filter((edge) => edge.id !== string.id),
                        )
                      }
                    />
                    <path
                      className="plot-string"
                      d={string.d}
                      markerEnd="url(#plot-arrow)"
                    />
                  </g>
                ) : null,
              )}
            </svg>
            <div className="plot-columns">
              {chapters.map((chapter, lane) => {
                const addY = chapter.plot.reduce(
                  (bottom, node) => Math.max(bottom, node.y + heightOf(node) + 12),
                  16,
                );
                return (
                  <section
                    className="plot-lane"
                    key={chapter.id}
                    style={{ width: LANE_W, height: HEADER_H + bodyHeights[lane] }}
                  >
                    <h3 className="plot-lane-title" title={chapter.title}>
                      {chapter.title}
                    </h3>
                    <div
                      className="plot-lane-body"
                      style={{ height: bodyHeights[lane] }}
                      onDoubleClick={(e) => addBeatAt(e, chapter)}
                    >
                      {chapter.plot.length === 0 && (
                        <p className="plot-empty">No plot beats yet</p>
                      )}
                      {chapter.plot.map((node) => (
                        <div
                          className={`plot-card${node.done ? " done" : ""}${connectFrom && connectFrom !== node.id ? " connect-target" : ""}`}
                          key={node.id}
                          ref={(el) => {
                            if (el) cardRefs.current.set(node.id, el);
                            else cardRefs.current.delete(node.id);
                          }}
                          style={{ top: node.y, left: CARD_INSET, width: CARD_W }}
                          onPointerDown={(e) => onCardDown(e, node)}
                        >
                          <div className="plot-card-tools">
                            <input
                              type="checkbox"
                              checked={!!node.done}
                              onChange={() =>
                                patchNode(node.id, { done: !node.done })
                              }
                              aria-label="Mark beat done"
                            />
                            <button
                              type="button"
                              className="plot-card-tool"
                              onClick={() => setConnectFrom(node.id)}
                              aria-label="Connect this beat to another"
                              title="Connect to another beat"
                            >
                              <svg
                                viewBox="0 0 24 24"
                                width="14"
                                height="14"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M9 12h6" />
                                <path d="M10 7H7a5 5 0 0 0 0 10h3" />
                                <path d="M14 7h3a5 5 0 0 1 0 10h-3" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="plot-card-tool"
                              onClick={() => removeBeat(node.id)}
                              aria-label="Delete this beat"
                              title="Delete beat"
                            >
                              <svg
                                viewBox="0 0 24 24"
                                width="14"
                                height="14"
                                fill="currentColor"
                                aria-hidden="true"
                              >
                                <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                              </svg>
                            </button>
                          </div>
                          {editing === node.id ? (
                            <textarea
                              className="plot-card-input"
                              rows={3}
                              autoFocus
                              aria-label="Plot beat"
                              value={node.text}
                              onChange={(e) =>
                                patchNode(node.id, { text: e.target.value })
                              }
                              onBlur={() => setEditing(null)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  // End editing only; keep the map open.
                                  e.stopPropagation();
                                  e.currentTarget.blur();
                                }
                              }}
                            />
                          ) : (
                            <p className="plot-card-text">
                              {node.text || "Empty beat"}
                            </p>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        className="plot-add"
                        style={{ top: addY, left: CARD_INSET, width: CARD_W }}
                        onClick={() => addBeat(chapter)}
                      >
                        + Plot beat
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
