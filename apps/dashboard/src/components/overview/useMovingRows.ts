import { RefObject, useLayoutEffect, useRef } from "react";

const MOVE_MS = 240;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

/**
 * Lets the rows of a list slide to their new places when `order` changes. The rows are where they belong at once, so
 * nothing has to wait, and only rows on the screen move. `order` holds the `data-row` of each row.
 */
export function useMovingRows(list: RefObject<HTMLElement>, order: string[]) {
  const key = order.join();
  const before = useRef<{ key: string; tops: Map<string, number> }>({ key: "", tops: new Map() });

  useLayoutEffect(() => {
    if (!list.current || before.current.key === key) return;
    const rows = Array.from(list.current.children) as HTMLElement[];
    // From the top of the list, so scrolling or a new incident above it doesn't count as a move.
    const tops = new Map(rows.map((row) => [row.dataset.row!, row.offsetTop]));
    const { tops: old } = before.current;
    before.current = { key, tops };
    if (old.size === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const listTop = list.current.getBoundingClientRect().top - (rows[0]?.offsetTop ?? 0);
    const isOnScreen = (top: number) => listTop + top > -100 && listTop + top < window.innerHeight;
    for (const row of rows) {
      const from = old.get(row.dataset.row!);
      const to = tops.get(row.dataset.row!)!;
      if (from === to || !isOnScreen(to)) continue;
      row.animate(
        // A row that comes from far away fades in at its place instead of racing across the page.
        from === undefined || !isOnScreen(from) ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translateY(${from - to}px)` }, { transform: "none" }],
        { duration: MOVE_MS, easing: EASE }
      );
    }
  }, [list, key]);
}
