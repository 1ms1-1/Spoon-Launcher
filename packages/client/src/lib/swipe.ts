import type React from "react";

interface Start {
  x: number;
  y: number;
  t: number;
}

const starts = new WeakMap<EventTarget, Start>();

/** Things a sideways swipe belongs to: typing, scrolling a wide block, a card's own frame. */
function swipeBelongsElsewhere(target: EventTarget | null, root: Element): boolean {
  let el = target instanceof Element ? target : null;
  if (el?.closest("input, textarea, select, iframe, [contenteditable='true'], [data-no-swipe]")) return true;
  for (; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}

/**
 * Touch handlers that call `onSwipe` when a finger moves clearly to the right (left → right).
 * Swipes from the very left edge are left to the phone's own back gesture.
 */
export function swipeRightHandlers(onSwipe: () => void, enabled = true) {
  return {
    onTouchStart: (e: React.TouchEvent) => {
      starts.delete(e.currentTarget);
      if (!enabled || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < 24 || swipeBelongsElsewhere(e.target, e.currentTarget)) return;
      starts.set(e.currentTarget, { x: t.clientX, y: t.clientY, t: Date.now() });
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = starts.get(e.currentTarget);
      starts.delete(e.currentTarget);
      if (!s || e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x;
      const dy = Math.abs(t.clientY - s.y);
      if (dx < 70 || dy > dx * 0.5 || Date.now() - s.t > 700) return;
      if ((window.getSelection()?.toString() ?? "").trim()) return;
      onSwipe();
    },
    onTouchCancel: (e: React.TouchEvent) => {
      starts.delete(e.currentTarget);
    },
  };
}
