import { closeWhenIdle } from "../../../lib/db/idle";
import { handleState } from "../../../lib/session";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  closeWhenIdle();
  return handleState(request);
}
