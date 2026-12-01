import { type DependencyList, type RefObject, useLayoutEffect } from 'react';

interface SingleLineFitOptions {
  /** CSS selector matching elements that must remain strictly single-line. */
  selector: string;
  /**
   * 'sheet' sets one uniform `--poem-effective-size` across the entire container;
   * 'per-row' fits each parent row independently (ideal for search/list cards).
   */
  mode?: 'sheet' | 'per-row';
  /** Horizontal safety buffer (px) inside each hemistich slot. */
  safetyPx?: number;
}

interface RowSlotWidths {
  colW: number;
  fullW: number;
}

function measureRowSlotWidths(row: HTMLElement): RowSlotWidths {
  const style = getComputedStyle(row);
  const padL = parseFloat(style.paddingLeft) || 0;
  const padR = parseFloat(style.paddingRight) || 0;
  const fullW = Math.max(0, row.clientWidth - padL - padR);
  let colW = fullW;

  if (style.display === 'grid') {
    const colCount = style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length;
    if (colCount >= 2) {
      const colGap = parseFloat(style.columnGap || '0') || 0;
      colW = Math.max(0, (fullW - colGap * (colCount - 1)) / colCount);
    }
  }

  return { colW, fullW };
}

function spansFullRow(el: HTMLElement, row: HTMLElement): boolean {
  if (el.classList.contains('hemistich-single')) {
    return true;
  }
  let verseChildCount = 0;
  for (let i = 0; i < row.children.length; i += 1) {
    if (!row.children[i].classList.contains('couplet-margin-num')) {
      verseChildCount += 1;
      if (verseChildCount > 1) return false;
    }
  }
  return true;
}

function getElementNaturalWidth(el: HTMLElement): number {
  return Math.max(el.scrollWidth, el.getBoundingClientRect().width);
}

/**
 * Automatically caps `--poem-effective-size` so every matched hemistich stays
 * on a single horizontal line at the current viewport and container width,
 * while preserving the user's chosen `--reader-font-size` whenever it already fits.
 */
export function useSingleLineSheetFit<T extends HTMLElement>(
  containerRef: RefObject<T | null>,
  { selector, mode = 'sheet', safetyPx = 10 }: SingleLineFitOptions,
  deps: DependencyList = [],
): void {
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let lastObservedWidth = container.getBoundingClientRect().width;

    const measureAndApply = () => {
      if (cancelled || container.clientWidth <= 0) return;

      const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
      if (!items.length) {
        container.style.removeProperty('--poem-effective-size');
        return;
      }

      if (mode === 'per-row') {
        const rowGroups = new Map<HTMLElement, HTMLElement[]>();
        for (const el of items) {
          const row = el.parentElement;
          if (!row) continue;
          const group = rowGroups.get(row);
          if (group) {
            group.push(el);
          } else {
            rowGroups.set(row, [el]);
          }
        }
        if (!rowGroups.size) return;

        // Pass 1 (write): clear per-row overrides before measuring at target CSS size
        for (const row of rowGroups.keys()) {
          row.style.removeProperty('--poem-effective-size');
        }

        // Pass 2 (read): compute required fitted size per row in one layout batch
        const pendingWrites: Array<[HTMLElement, number | null]> = [];
        for (const [row, rowItems] of rowGroups.entries()) {
          const targetFontPx = parseFloat(getComputedStyle(rowItems[0]).fontSize) || 25;
          const { colW, fullW } = measureRowSlotWidths(row);
          if (fullW <= 0) continue;

          let minRatio = 1;
          for (const el of rowItems) {
            const slotW = spansFullRow(el, row) ? fullW : colW;
            const safeW = Math.max(40, slotW - safetyPx);
            const textW = getElementNaturalWidth(el);
            if (textW > safeW) {
              minRatio = Math.min(minRatio, safeW / textW);
            }
          }

          if (minRatio < 1) {
            const fittedPx = Math.max(9.5, Math.floor(targetFontPx * minRatio * 10) / 10);
            pendingWrites.push([row, fittedPx]);
          } else {
            pendingWrites.push([row, null]);
          }
        }

        // Pass 3 (write): apply only rows that exceed their slot
        for (const [row, fittedPx] of pendingWrites) {
          if (fittedPx !== null) {
            row.style.setProperty('--poem-effective-size', `${fittedPx}px`);
          }
        }
        return;
      }

      // Uniform 'sheet' mode
      container.style.removeProperty('--poem-effective-size');
      const targetFontPx = parseFloat(getComputedStyle(items[0]).fontSize) || 25;
      const rowWidthCache = new WeakMap<HTMLElement, RowSlotWidths>();

      let minRatio = 1;
      for (const el of items) {
        const row = el.parentElement;
        if (!row) continue;

        let widths = rowWidthCache.get(row);
        if (!widths) {
          widths = measureRowSlotWidths(row);
          rowWidthCache.set(row, widths);
        }
        if (widths.fullW <= 0) continue;

        const slotW = spansFullRow(el, row) ? widths.fullW : widths.colW;
        const safeW = Math.max(40, slotW - safetyPx);
        const textW = getElementNaturalWidth(el);
        if (textW > safeW) {
          minRatio = Math.min(minRatio, safeW / textW);
        }
      }

      if (minRatio < 1) {
        const fittedPx = Math.max(9.5, Math.floor(targetFontPx * minRatio * 10) / 10);
        container.style.setProperty('--poem-effective-size', `${fittedPx}px`);
      }
    };

    measureAndApply();

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextWidth = entry.contentRect.width;
      if (Math.abs(nextWidth - lastObservedWidth) > 0.5) {
        lastObservedWidth = nextWidth;
        measureAndApply();
      }
    });
    ro.observe(container);

    const mo = new MutationObserver(() => {
      measureAndApply();
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-font-preset'],
    });

    const onFontLoad = () => {
      if (!cancelled) {
        measureAndApply();
      }
    };
    document.fonts?.ready.then(onFontLoad);
    document.fonts?.addEventListener?.('loadingdone', onFontLoad);

    return () => {
      cancelled = true;
      ro.disconnect();
      mo.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', onFontLoad);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, selector, mode, safetyPx, ...deps]);
}
