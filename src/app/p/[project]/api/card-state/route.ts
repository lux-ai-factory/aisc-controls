/**
 * The project's latest card state, with who stored its card and when: what a page drawn on an earlier one
 * asks now and then, to say "The AI card changed since you started" (CardChangedBanner). A read: anyone who
 * may read the project.
 */
import { projectDbFor } from "@/lib/projectDb";
import { cardChange } from "@/vendor/aisc-access/cardChange";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ project: string }> }): Promise<Response> {
  const { project } = await params;
  const prisma = await projectDbFor(project, { write: false });
  return Response.json({ change: await cardChange(prisma) }, { headers: { "Cache-Control": "no-store" } });
}
