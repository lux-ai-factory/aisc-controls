"use client";

import { useEffect, useState } from "react";
import { cardChangedSince, type CardChange, type DrawnCardState } from "@/vendor/aisc-access/cardChange";

/** How often the page asks whether the card moved, and again whenever it comes back into view. */
const EVERY_MS = 30_000;

// "The AI card changed since you started (who, when)": shown once the project's card state is no longer the one
// the page was drawn on. The page asks its app's card-state route now and then; a route that does not answer
// leaves the banner as it was.
export default function CardChangedBanner({ drawn, statusUrl }: { drawn: DrawnCardState | null; statusUrl: string }) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const ask = async () => {
      try {
        const answer = await fetch(statusUrl, { cache: "no-store" });
        if (!answer.ok) return;
        const { change } = (await answer.json()) as { change: CardChange | null };
        if (live) setSaid(cardChangedSince(drawn, change));
      } catch {
        // not answering says nothing about the card
      }
    };
    const timer = setInterval(ask, EVERY_MS);
    const onFocus = () => void ask();
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [drawn?.version, drawn?.revision, statusUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  return said ? <p className="info-banner" role="status">{said}</p> : null;
}
