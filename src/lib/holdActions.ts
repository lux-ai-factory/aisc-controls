"use server";

import { changePart, type ChangeAnswer } from "@/vendor/aisc-access/workParts";
import { callerToken } from "@/lib/access/callerToken";
import { platformUrl } from "@/lib/appUrls";

/** Take or release a part of a task through the platform, as the person using the page; the platform decides
 *  and its refusal comes back in its words. */
export async function changeHold(
  project: string,
  kind: string,
  subject: string,
  part: string,
  action: "take" | "release",
): Promise<ChangeAnswer> {
  return changePart(project, kind, subject, part, action === "release" ? "release" : "take",
                    { platformUrl: platformUrl(), token: await callerToken() });
}
