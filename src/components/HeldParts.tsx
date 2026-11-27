"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { holderLine, type HeldTask } from "@/vendor/aisc-access/workParts";
import { changeHold } from "@/lib/holdActions";

// Who holds each part of a task, with Take where the platform says the person may take a part nobody holds and
// Release where they hold it. What they may do is the platform's answer; a refusal is shown in its words. While
// the project does not hold parts, nothing is shown.
export default function HeldParts({
  project,
  kind,
  subject,
  task,
}: {
  project: string;
  kind: string;
  subject: string;
  task: HeldTask;
}) {
  const router = useRouter();
  const [said, setSaid] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (!task.on) return null;
  const change = (part: string, action: "take" | "release") =>
    startTransition(async () => {
      const done = await changeHold(project, kind, subject, part, action);
      if (!done.ok) {
        setSaid(done.message);
        return;
      }
      setSaid(null);
      router.refresh();
    });
  return (
    <section className="held-parts" aria-label="Who holds each part">
      <ul>
        {task.parts.map((part) => (
          <li key={part.key}>
            <span>{holderLine(part)}</span>
            {part.canTake && (
              <button type="button" className="btn ghost" disabled={pending}
                      onClick={() => change(part.key, "take")}>Take</button>
            )}
            {part.canRelease && (
              <button type="button" className="btn ghost" disabled={pending}
                      onClick={() => change(part.key, "release")}>Release</button>
            )}
          </li>
        ))}
      </ul>
      {said && <p className="error" role="status">{said}</p>}
    </section>
  );
}
