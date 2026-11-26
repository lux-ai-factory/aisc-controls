"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { writableProject } from "@/lib/projectDb";
import { parseAnswers, REVISED } from "@/lib/checklistForm";
import { emitEvent } from "@/vendor/aisc-ledger/emit";
import { submissionState } from "@/lib/ledger/state";
import { latestVersion } from "@/lib/systemVersion";
import { claimSections } from "@/lib/checklistSections";
import { callerIdentity } from "@/lib/access/callerIdentity";
import { HoldRefused } from "@/vendor/aisc-access/holds";
import type { Refusal } from "@/vendor/aisc-access/refusal";

const schema = z.object({
  // trimmed, as saveDraft trims it: a blank label is refused here too
  label: z.string().trim().min(1, "Give this submission a name"),
});

export type SubmitState = { error?: string; refusal?: Refusal } | undefined;

export async function submitForm(
  project: string,
  checklistId: string,
  _prev: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  const { prisma, refused } = await writableProject(project);
  if (refused) return refused;
  const parsed = schema.safeParse({ label: formData.get("label") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const checklist = await prisma.checklist.findUnique({
    where: { id: checklistId },
    include: { questions: true },
  });
  if (!checklist) return { error: "Checklist not found." };

  const validIds = new Set(checklist.questions.map((q) => q.id));
  const given = parseAnswers(formData, validIds);
  const person = await callerIdentity();
  const categories = new Map(checklist.questions.map((q) => [q.id, q.category]));

  // The submission and its ledger event, in one transaction. A review of the checklist locks it to
  // replace its questions: this waits for it, and refuses answers to questions it removed rather than
  // failing on the foreign key.
  const created = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM controls.checklist WHERE id = ${checklistId} FOR SHARE`;
    const current = new Set((await tx.question.findMany({ where: { checklistId }, select: { id: true } }))
      .map((q) => q.id));
    if (given.some((a) => !current.has(a.questionId))) return null;
    // Each answer carries the card version that is the latest now, as saveDraft stamps a new or changed
    // one: read in this transaction from the project's own database.
    const latest = given.length ? await latestVersion(tx) : null;
    const answeredAt = new Date();
    const answers = given.map((answer) => ({
      ...answer,
      systemVersionPid: latest?.pid ?? null,
      systemVersionNumber: latest?.number ?? null,
      systemCardRevision: latest?.revision ?? null,
      answeredAt,
    }));
    const made = await tx.submission.create({
      data: {
        checklistId,
        label: parsed.data.label,
        answers: { create: answers },
      },
      select: { id: true },
    });
    // the sections the new submission answers are held by the person who made it
    await claimSections(tx, made.id, given.map((a) => categories.get(a.questionId) ?? null), person);
    const state = submissionState(parsed.data.label, "Draft", answers);
    await emitEvent(tx, {
      action: "controls.submission.created",
      itemType: "submission",
      itemId: made.id,
      details: { checklist: checklistId },
      content: state,
      after: state,
    });
    return made;
  }).catch((err: unknown) => {
    if (err instanceof HoldRefused) return err;
    throw err;
  });
  if (created instanceof HoldRefused) return { error: created.refusal.message, refusal: created.refusal };
  if (!created) return { error: REVISED };

  redirect(`/p/${project}/submissions/${created.id}`);
}
