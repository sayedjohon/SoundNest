import React, { useLayoutEffect, useRef, useState } from "react";

interface TagStripProps {
  tags: string[];
  folderLabel?: string;
  folderTitle?: string;
}

/**
 * Responsive single-line tag strip.
 * Measures actual available width via ResizeObserver so tags gracefully
 * collapse into a "+N" badge BEFORE ever clipping mid-character.
 */
export const TagStrip: React.FC<TagStripProps> = ({
  tags,
  folderLabel,
  folderTitle,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(3);

  // Prioritize meaningful category/mood tags over pack:/sfx- prefixes
  const prioritized = React.useMemo(() => {
    const main = tags.filter(
      (t) => !t.startsWith("pack:") && !t.startsWith("sfx-")
    );
    return main.length > 0 ? main : tags;
  }, [tags]);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const recalc = () => {
      const avail = el.clientWidth;
      if (avail <= 0) return;
      // Reserve space for potential "+N" badge (~30px) + minimal padding
      const reserve = 34;
      const gap = 4;
      // Estimate pill width accurately (font-size 9.5px ~ 5.6px/char + 12px padding/border)
      let used = 0;
      let count = 0;
      const maxToTry = Math.min(prioritized.length, 4);
      for (let i = 0; i < maxToTry; i++) {
        const label = prioritized[i];
        const estW = Math.min(110, Math.ceil(label.length * 5.8 + 14));
        const needsPlus = i < tags.length - 1;
        const needed = used + (count > 0 ? gap : 0) + estW + (needsPlus ? gap + reserve : 0);
        if (needed <= avail) {
          used += (count > 0 ? gap : 0) + estW;
          count++;
        } else {
          break;
        }
      }
      setVisibleCount(count);
    };

    recalc();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [prioritized, tags.length]);

  const shown = prioritized.slice(0, visibleCount);
  const hiddenCount = Math.max(0, tags.length - shown.length);

  return (
    <div ref={wrapRef} className="sfx-row-meta-line">
      {shown.map((t) => (
        <span key={t} className="sfx-row-tag" title={t}>
          {t}
        </span>
      ))}
      {hiddenCount > 0 && (
        <span
          className="sfx-row-tag sfx-row-tag-more"
          title={tags.join(", ")}
          aria-label={`${hiddenCount} more tags: ${tags.join(", ")}`}
        >
          +{hiddenCount}
        </span>
      )}
      {folderLabel && visibleCount >= 1 && (
        <span className="sfx-row-folder" title={folderTitle || folderLabel}>
          {folderLabel}
        </span>
      )}
    </div>
  );
};
