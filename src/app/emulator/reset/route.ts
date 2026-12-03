import { handleReset } from "@/lib/control";

export const runtime = "nodejs";

export function POST(req: Request): Promise<Response> {
  return handleReset(req);
}
