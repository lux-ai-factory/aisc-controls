import { readParts } from "@/vendor/aisc-access/workParts";
import { callerToken } from "@/lib/access/callerToken";
import { platformUrl } from "@/lib/appUrls";
import HeldParts from "./HeldParts";

// Who holds the parts of a task, read from the platform as the person using the page. A task the platform does
// not have yet shows nothing: the first save on a part takes it. A platform that cannot answer is said, and the
// page goes on.
export default async function WhoHolds({ project, kind, subject }: { project: string; kind: string; subject: string }) {
  const answer = await readParts(project, kind, subject, { platformUrl: platformUrl(), token: await callerToken() });
  if (!answer.ok) return <p className="info-banner">Who holds each part could not be read: {answer.message}</p>;
  if (!answer.task) return null;
  return <HeldParts project={project} kind={kind} subject={subject} task={answer.task} />;
}
