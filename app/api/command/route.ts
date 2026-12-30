import { handleCommand } from "../../../lib/session";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleCommand(request);
}
