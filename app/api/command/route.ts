import { closeWhenIdle } from "../../../lib/db/idle";
import { handleCommand } from "../../../lib/session";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  closeWhenIdle();
  return handleCommand(request);
}
