import { personFromRequest, type Person } from "./auth";

/** The signed-in person, or a ready error response. */
export function signedIn(req: Request, role?: "approver"): { person: Person } | { error: Response } {
  const person = personFromRequest(req);
  if (!person) return { error: Response.json({ error: "Sign in with your access code first." }, { status: 401 }) };
  if (role === "approver" && person.role !== "approver") {
    return { error: Response.json({ error: `${person.name} can view but not approve. Only approvers can change the cluster.` }, { status: 403 }) };
  }
  return { person };
}
