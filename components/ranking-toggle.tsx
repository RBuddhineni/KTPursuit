"use client";
// Segmented control: Best Overall Match | Most KTP Alumni.
// A WAI-ARIA radio group: Tab focuses the selected option, arrow keys move between options.
import { useRef } from "react";
import { RANKING_MODES, type RankingMode } from "@/lib/ranking";

export function RankingToggle({ mode, onChange }: { mode: RankingMode; onChange: (m: RankingMode) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = RANKING_MODES.findIndex((m) => m.id === mode);

  function onKeyDown(e: React.KeyboardEvent) {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const jump = e.key === "Home" ? 0 : e.key === "End" ? RANKING_MODES.length - 1 : null;
    if (!delta && jump === null) return;
    e.preventDefault();
    const next = jump ?? (current + delta + RANKING_MODES.length) % RANKING_MODES.length;
    onChange(RANKING_MODES[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div>
      <div
        role="radiogroup"
        aria-label="Rank results by"
        onKeyDown={onKeyDown}
        className="grid grid-cols-2 rounded-xl border border-line bg-white p-1 shadow-sm sm:inline-grid"
      >
        {RANKING_MODES.map((m, i) => {
          const on = m.id === mode;
          return (
            <button
              key={m.id}
              ref={(el) => { refs.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(m.id)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                on ? "bg-navy text-white shadow-sm" : "text-navy hover:bg-tint"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-sm text-muted" aria-live="polite">
        {RANKING_MODES[current]?.description}
      </p>
    </div>
  );
}
