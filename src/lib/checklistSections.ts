/**
 * The sections of a checklist, as its fill and draft pages show them (one per question category, under its
 * heading). Each section of a submission is a part one person holds at a time
 * (docs/specs/who-does-what.md, section 2): a save claims the sections whose answers it changes.
 */
import { claimForSave } from "@/vendor/aisc-access/holds";

export type ChecklistSection = { key: string; label: string };

/** The section a question of `category` belongs to. Questions with no category are one section. */
export function sectionOf(category: string | null): ChecklistSection {
  return category ? { key: `category:${category}`, label: category } : { key: "questions", label: "Questions" };
}

/**
 * Claim, for the person saving, every section of `categories` in submission `submissionId`, inside the
 * transaction that writes and before it writes. In key order, so two saves claiming the same sections take
 * their locks in the same order. Throws HoldRefused when someone else holds one.
 */
export async function claimSections(
  tx: Parameters<typeof claimForSave>[0],
  submissionId: string,
  categories: Iterable<string | null>,
  person: { subject: string; name: string },
): Promise<void> {
  const sections = new Map([...categories].map((c) => [sectionOf(c).key, sectionOf(c)]));
  for (const key of [...sections.keys()].sort()) {
    const { label } = sections.get(key)!;
    await claimForSave(tx, "fill_checklist", submissionId, key, label, person.subject, person.name);
  }
}
