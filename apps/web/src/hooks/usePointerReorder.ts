import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';

/** Returns a new array with the item moved from `fromIndex` to `toIndex`. */
export function reorderArray<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  const next = items.slice();
  if (
    fromIndex < 0 ||
    fromIndex >= next.length ||
    toIndex < 0 ||
    toIndex >= next.length ||
    fromIndex === toIndex
  ) {
    return next;
  }
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) {
    return next;
  }
  next.splice(toIndex, 0, moved);
  return next;
}

export interface ReorderItemMetric {
  top: number;
  height: number;
}

/**
 * Pure helper: computes how far a non-dragged row should be shifted while a
 * sibling is being dragged. Returns a pixel offset (positive = down, negative =
 * up) relative to the row's resting position.
 */
export function computeDragShift(
  index: number,
  draggingIndex: number | null,
  overIndex: number | null,
  shiftPx: number,
): number {
  if (
    draggingIndex === null ||
    overIndex === null ||
    draggingIndex === overIndex ||
    index === draggingIndex ||
    shiftPx <= 0
  ) {
    return 0;
  }
  if (overIndex > draggingIndex && index > draggingIndex && index <= overIndex) {
    return -shiftPx;
  }
  if (overIndex < draggingIndex && index >= overIndex && index < draggingIndex) {
    return shiftPx;
  }
  return 0;
}

/**
 * Pure helper: computes the vertical insertion-rail position (in list-local
 * coordinates) where a dragged row would land given the target `overIndex`.
 */
export function computeRailY(
  metrics: readonly ReorderItemMetric[],
  draggingIndex: number | null,
  overIndex: number | null,
): number | null {
  if (draggingIndex === null || overIndex === null || draggingIndex === overIndex) {
    return null;
  }
  const target = metrics[overIndex];
  if (!target) {
    return null;
  }
  if (overIndex < draggingIndex) {
    if (overIndex === 0) {
      return target.top;
    }
    const prev = metrics[overIndex - 1];
    return prev ? (prev.top + prev.height + target.top) / 2 : target.top;
  }
  const bottom = target.top + target.height;
  if (overIndex >= metrics.length - 1) {
    return bottom;
  }
  const next = metrics[overIndex + 1];
  return next ? (bottom + next.top) / 2 : bottom;
}

export interface PointerHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  style: CSSProperties;
}

export interface RowDragProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  style: CSSProperties;
}

export interface UsePointerReorderOptions {
  itemCount: number;
  enabled: boolean;
  onMove: (fromIndex: number, toIndex: number) => void;
}

export interface UsePointerReorderResult {
  listRef: RefObject<HTMLUListElement | null>;
  draggingIndex: number | null;
  overIndex: number | null;
  handleProps: (index: number) => PointerHandleProps;
  dragOffsetY: number;
  railY: number | null;
  itemStyle: (index: number) => CSSProperties;
  rowDragProps: (index: number) => RowDragProps;
  consumeSuppressedClick: () => boolean;
  skipNextFlipRef: RefObject<boolean>;
}

const EDGE_PX = 28;
const SCROLL_STEP_PX = 10;
const ROW_DRAG_THRESHOLD_PX = 5;

function findScrollableAncestor(node: HTMLElement | null): HTMLElement | null {
  let cursor: HTMLElement | null = node;
  while (cursor) {
    const overflowY = window.getComputedStyle(cursor).overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cursor.scrollHeight > cursor.clientHeight
    ) {
      return cursor;
    }
    cursor = cursor.parentElement;
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

interface PendingDrag {
  pointerId: number;
  index: number;
  startX: number;
  startY: number;
  targetEl: HTMLElement;
}

/**
 * Unified Pointer Events drag-and-drop reordering. Works with a single pointer
 * (mouse, touch or pen) and relies on pointer capture so the dragged row keeps
 * receiving move/up events across iOS Safari and Android Chrome.
 */
export function usePointerReorder({
  itemCount,
  enabled,
  onMove,
}: UsePointerReorderOptions): UsePointerReorderResult {
  const listRef = useRef<HTMLUListElement | null>(null);
  const [draggingIndex, setDraggingIndexState] = useState<number | null>(null);
  const [overIndex, setOverIndexState] = useState<number | null>(null);
  const [dragOffsetY, setDragOffsetYState] = useState(0);
  const [railY, setRailYState] = useState<number | null>(null);

  const draggingIndexRef = useRef<number | null>(null);
  const overIndexRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const dragOffsetYRef = useRef(0);
  const skipNextFlipRef = useRef(false);
  const suppressedClickRef = useRef(false);
  const suppressClearTimerRef = useRef<number | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);

  const metricsRef = useRef<ReorderItemMetric[]>([]);
  const gapRef = useRef(0);
  const shiftPxRef = useRef(0);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const startScrollTopRef = useRef(0);
  const startClientYRef = useRef(0);
  const listStartTopRef = useRef(0);
  const minOffsetRef = useRef(0);
  const maxOffsetRef = useRef(0);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const setDraggingIndex = useCallback((value: number | null) => {
    draggingIndexRef.current = value;
    setDraggingIndexState(value);
  }, []);

  const setOverIndex = useCallback((value: number | null) => {
    overIndexRef.current = value;
    setOverIndexState(value);
  }, []);

  const snapshotGeometry = useCallback((fromIndex: number, clientY: number) => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const listTop = list.getBoundingClientRect().top;
    const items = Array.from(list.querySelectorAll<HTMLElement>('[data-reorder-item]'));
    const metrics: ReorderItemMetric[] = [];
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      metrics.push({ top: rect.top - listTop, height: rect.height });
    }
    metricsRef.current = metrics;

    const first = metrics[0];
    const second = metrics[1];
    const gap =
      first && second
        ? Math.max(0, second.top - (first.top + first.height))
        : 0;
    gapRef.current = gap;

    const dragged = metrics[fromIndex];
    const draggedHeight = dragged?.height ?? 0;
    shiftPxRef.current = draggedHeight + gap;

    const scroller = findScrollableAncestor(list);
    scrollerRef.current = scroller;
    startScrollTopRef.current = scroller?.scrollTop ?? 0;
    startClientYRef.current = clientY;
    listStartTopRef.current = listTop;

    const last = metrics[metrics.length - 1];
    if (first && last && dragged) {
      minOffsetRef.current = first.top - dragged.top;
      maxOffsetRef.current = last.top + last.height - (dragged.top + dragged.height);
    } else {
      minOffsetRef.current = 0;
      maxOffsetRef.current = 0;
    }
  }, []);

  const autoScroll = useCallback((clientY: number) => {
    const scroller = findScrollableAncestor(listRef.current);
    if (!scroller) {
      return;
    }
    const rect = scroller.getBoundingClientRect();
    const top = rect.top + EDGE_PX;
    const bottom = rect.bottom - EDGE_PX;
    if (clientY < top) {
      scroller.scrollTop -= SCROLL_STEP_PX;
    } else if (clientY > bottom) {
      scroller.scrollTop += SCROLL_STEP_PX;
    }
  }, []);

  const handlePointerMove = useCallback(
    (clientY: number) => {
      const from = draggingIndexRef.current;
      if (from === null) {
        return;
      }
      const metrics = metricsRef.current;
      if (metrics.length === 0) {
        return;
      }

      const scroller = scrollerRef.current;
      const scrollDelta = (scroller?.scrollTop ?? 0) - startScrollTopRef.current;
      const rawOffsetY = clientY - startClientYRef.current + scrollDelta;
      const clamped = Math.min(
        maxOffsetRef.current + 6,
        Math.max(minOffsetRef.current - 6, rawOffsetY),
      );
      dragOffsetYRef.current = clamped;
      setDragOffsetYState(clamped);

      const listStartTop = listStartTopRef.current;
      let targetOverIndex: number | null = null;
      for (let index = 0; index < metrics.length; index += 1) {
        const metric = metrics[index];
        if (!metric) {
          continue;
        }
        const midpoint = listStartTop - scrollDelta + metric.top + metric.height / 2;
        if (clientY < midpoint) {
          targetOverIndex = index;
          break;
        }
      }
      if (targetOverIndex === null) {
        targetOverIndex = metrics.length - 1;
      }
      setOverIndex(targetOverIndex);
      setRailYState(computeRailY(metrics, from, targetOverIndex));

      autoScroll(clientY);
    },
    [autoScroll, setOverIndex],
  );

  const cancel = useCallback(
    (pointerId: number) => {
      if (activePointerIdRef.current !== pointerId) {
        return;
      }
      activePointerIdRef.current = null;
      setDraggingIndex(null);
      setOverIndex(null);
      dragOffsetYRef.current = 0;
      setDragOffsetYState(0);
      setRailYState(null);
    },
    [setDraggingIndex, setOverIndex],
  );

  const commit = useCallback(
    (pointerId: number) => {
      if (activePointerIdRef.current !== pointerId) {
        return;
      }
      const from = draggingIndexRef.current;
      const to = overIndexRef.current;
      activePointerIdRef.current = null;
      setDraggingIndex(null);
      setOverIndex(null);
      dragOffsetYRef.current = 0;
      setDragOffsetYState(0);
      setRailYState(null);
      if (
        from !== null &&
        to !== null &&
        from !== to &&
        from >= 0 &&
        from < itemCount &&
        to >= 0 &&
        to < itemCount
      ) {
        skipNextFlipRef.current = true;
        onMoveRef.current(from, to);
      }
    },
    [itemCount, setDraggingIndex, setOverIndex],
  );

  const scheduleSuppressedClickClear = useCallback(() => {
    if (suppressClearTimerRef.current !== null) {
      window.clearTimeout(suppressClearTimerRef.current);
    }
    suppressClearTimerRef.current = window.setTimeout(() => {
      suppressClearTimerRef.current = null;
      suppressedClickRef.current = false;
    }, 50);
  }, []);

  const consumeSuppressedClick = useCallback(() => {
    if (suppressedClickRef.current) {
      suppressedClickRef.current = false;
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    return () => {
      if (suppressClearTimerRef.current !== null) {
        window.clearTimeout(suppressClearTimerRef.current);
      }
    };
  }, []);

  const handleProps = useCallback(
    (index: number): PointerHandleProps => ({
      onPointerDown: (event) => {
        if (!enabledRef.current) {
          return;
        }
        if (event.pointerType === 'mouse' && event.button !== 0) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // ignore
        }
        if (
          event.pointerType === 'touch' &&
          typeof navigator !== 'undefined' &&
          typeof navigator.vibrate === 'function'
        ) {
          navigator.vibrate(12);
        }
        activePointerIdRef.current = event.pointerId;
        snapshotGeometry(index, event.clientY);
        setDraggingIndex(index);
        setOverIndex(index);
        dragOffsetYRef.current = 0;
        setDragOffsetYState(0);
        setRailYState(null);
      },
      onPointerMove: (event) => {
        if (activePointerIdRef.current !== event.pointerId) {
          return;
        }
        if (draggingIndexRef.current === null) {
          return;
        }
        handlePointerMove(event.clientY);
      },
      onPointerUp: (event) => {
        if (activePointerIdRef.current !== event.pointerId) {
          return;
        }
        commit(event.pointerId);
        try {
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        } catch {
          // ignore
        }
      },
      onPointerCancel: (event) => {
        cancel(event.pointerId);
      },
      onLostPointerCapture: (event) => {
        cancel(event.pointerId);
      },
      style: {
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      },
    }),
    [cancel, commit, handlePointerMove, setDraggingIndex, setOverIndex, snapshotGeometry],
  );

  const rowDragProps = useCallback(
    (index: number): RowDragProps => ({
      onPointerDown: (event) => {
        if (!enabledRef.current) {
          return;
        }
        if (event.pointerType === 'touch') {
          return;
        }
        if (event.button !== 0) {
          return;
        }
        const target = event.target as HTMLElement | null;
        if (target?.closest('input, textarea, select, a, [data-no-drag]')) {
          return;
        }
        pendingDragRef.current = {
          pointerId: event.pointerId,
          index,
          startX: event.clientX,
          startY: event.clientY,
          targetEl: event.currentTarget,
        };
      },
      onPointerMove: (event) => {
        if (activePointerIdRef.current === event.pointerId && draggingIndexRef.current !== null) {
          event.preventDefault();
          handlePointerMove(event.clientY);
          return;
        }
        const pending = pendingDragRef.current;
        if (!pending || pending.pointerId !== event.pointerId) {
          return;
        }
        if ((event.buttons & 1) === 0) {
          pendingDragRef.current = null;
          return;
        }
        const dx = event.clientX - pending.startX;
        const dy = event.clientY - pending.startY;
        if (Math.hypot(dx, dy) <= ROW_DRAG_THRESHOLD_PX) {
          return;
        }
        pendingDragRef.current = null;
        event.preventDefault();
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // ignore
        }
        suppressedClickRef.current = true;
        activePointerIdRef.current = event.pointerId;
        snapshotGeometry(pending.index, pending.startY);
        setDraggingIndex(pending.index);
        setOverIndex(pending.index);
        dragOffsetYRef.current = 0;
        setDragOffsetYState(0);
        setRailYState(null);
        handlePointerMove(event.clientY);
      },
      onPointerUp: (event) => {
        if (activePointerIdRef.current === event.pointerId) {
          commit(event.pointerId);
          try {
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          } catch {
            // ignore
          }
          scheduleSuppressedClickClear();
        } else {
          pendingDragRef.current = null;
        }
      },
      onPointerCancel: (event) => {
        if (activePointerIdRef.current === event.pointerId) {
          cancel(event.pointerId);
          scheduleSuppressedClickClear();
        } else {
          pendingDragRef.current = null;
        }
      },
      onLostPointerCapture: (event) => {
        if (activePointerIdRef.current === event.pointerId) {
          cancel(event.pointerId);
          scheduleSuppressedClickClear();
        } else {
          pendingDragRef.current = null;
        }
      },
      style: {},
    }),
    [
      cancel,
      commit,
      handlePointerMove,
      scheduleSuppressedClickClear,
      setDraggingIndex,
      setOverIndex,
      snapshotGeometry,
    ],
  );

  const itemStyle = useCallback(
    (index: number): CSSProperties => {
      if (draggingIndex === null) {
        return {};
      }
      if (index === draggingIndex) {
        return {
          transform: `translate3d(0, ${dragOffsetY}px, 0) scale(1.015)`,
          zIndex: 20,
          position: 'relative',
          willChange: 'transform',
        };
      }
      const shift = computeDragShift(index, draggingIndex, overIndex, shiftPxRef.current);
      return {
        transform: `translate3d(0, ${shift}px, 0)`,
        transition: prefersReducedMotion()
          ? undefined
          : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        willChange: 'transform',
      };
    },
    [draggingIndex, dragOffsetY, overIndex],
  );

  return {
    listRef,
    draggingIndex,
    overIndex,
    handleProps,
    dragOffsetY,
    railY,
    itemStyle,
    rowDragProps,
    consumeSuppressedClick,
    skipNextFlipRef,
  };
}

export interface UseTouchLongPressOptions {
  enabled: boolean;
  delayMs?: number;
  moveTolerancePx?: number;
  onTrigger: () => void;
}

export interface UseTouchLongPressResult {
  handleProps: () => PointerHandleProps;
  /** True once after a long press fired; call in the row's click handler. */
  consumeSuppressedClick: () => boolean;
}

/**
 * Touch-only long press that never blocks scrolling: it skips `preventDefault`
 * and cancels as soon as the finger moves beyond a small tolerance.
 */
export function useTouchLongPress({
  enabled,
  delayMs = 400,
  moveTolerancePx = 8,
  onTrigger,
}: UseTouchLongPressOptions): UseTouchLongPressResult {
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const suppressedRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clear, [clear]);

  const consumeSuppressedClick = useCallback(() => {
    if (suppressedRef.current) {
      suppressedRef.current = false;
      return true;
    }
    return false;
  }, []);

  const handleProps = useCallback((): PointerHandleProps => {
    const touchSafeStyle: CSSProperties = {
      WebkitTouchCallout: 'none',
      WebkitUserSelect: 'none',
      userSelect: 'none',
    };
    return {
      onPointerDown: (event) => {
        if (!enabledRef.current || event.pointerType !== 'touch') {
          return;
        }
        startRef.current = { x: event.clientX, y: event.clientY };
        pointerIdRef.current = event.pointerId;
        suppressedRef.current = false;
        clear();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          suppressedRef.current = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
          onTriggerRef.current();
        }, delayMs);
      },
      onPointerMove: (event) => {
        if (pointerIdRef.current !== event.pointerId) {
          return;
        }
        const start = startRef.current;
        if (!start) {
          return;
        }
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.hypot(dx, dy) > moveTolerancePx) {
          clear();
          startRef.current = null;
        }
      },
      onPointerUp: (event) => {
        if (pointerIdRef.current !== event.pointerId) {
          return;
        }
        clear();
        startRef.current = null;
        pointerIdRef.current = null;
      },
      onPointerCancel: (event) => {
        if (pointerIdRef.current !== event.pointerId) {
          return;
        }
        clear();
        startRef.current = null;
        pointerIdRef.current = null;
      },
      onLostPointerCapture: () => {
        clear();
        startRef.current = null;
        pointerIdRef.current = null;
      },
      style: touchSafeStyle,
    };
  }, [clear, delayMs, moveTolerancePx]);

  return { handleProps, consumeSuppressedClick };
}

/**
 * FLIP animation for external reorders (e.g. the up/down arrow buttons): when
 * `itemKeys` changes, measure each `[data-flip-key]` element's new top and
 * animate the delta from its previous position. Pass `skipNextRef` to skip one
 * animation after a pointer-driven reorder already moved the rows visually.
 */
export function useFlipReorder(
  listRef: RefObject<HTMLUListElement | null>,
  itemKeys: readonly string[],
  skipNextRef?: RefObject<boolean>,
): void {
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const keys = itemKeys.join('|');

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }

    const elements = Array.from(list.querySelectorAll<HTMLElement>('[data-flip-key]'));
    const nextTops = new Map<string, number>();
    for (const el of elements) {
      const key = el.getAttribute('data-flip-key');
      if (key !== null) {
        nextTops.set(key, el.getBoundingClientRect().top);
      }
    }

    const prevTops = prevTopsRef.current;
    prevTopsRef.current = nextTops;

    if (skipNextRef?.current) {
      skipNextRef.current = false;
      return;
    }

    if (prefersReducedMotion()) {
      return;
    }

    const moved: Array<{ el: HTMLElement; deltaY: number }> = [];
    for (const el of elements) {
      const key = el.getAttribute('data-flip-key');
      if (key === null) {
        continue;
      }
      const prevTop = prevTops.get(key);
      const nextTop = nextTops.get(key);
      if (prevTop === undefined || nextTop === undefined) {
        continue;
      }
      const deltaY = prevTop - nextTop;
      if (Math.abs(deltaY) >= 1) {
        moved.push({ el, deltaY });
      }
    }

    if (moved.length === 0) {
      return;
    }

    for (const { el, deltaY } of moved) {
      el.style.transition = 'none';
      el.style.transform = `translate3d(0, ${deltaY}px, 0)`;
    }

    void list.offsetHeight;

    const onTransitionEnd = (event: TransitionEvent): void => {
      if (event.propertyName !== 'transform') {
        return;
      }
      const el = event.currentTarget as HTMLElement;
      el.style.transition = '';
    };

    for (const { el } of moved) {
      el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = '';
      el.addEventListener('transitionend', onTransitionEnd, { once: true });
    }

    const safetyTimer = window.setTimeout(() => {
      for (const { el } of moved) {
        el.style.transition = '';
        el.style.transform = '';
      }
    }, 260);

    return () => {
      window.clearTimeout(safetyTimer);
      for (const { el } of moved) {
        el.removeEventListener('transitionend', onTransitionEnd);
        el.style.transition = '';
        el.style.transform = '';
      }
    };
  }, [keys, listRef, skipNextRef]);
}
