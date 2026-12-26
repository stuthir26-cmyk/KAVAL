import { connection } from "next/server";
import { readAudit, readHistory } from "@/lib/store";


export async function GET() {
  await connection();
  return Response.json({ audit: await readAudit(), history: await readHistory() });
}
