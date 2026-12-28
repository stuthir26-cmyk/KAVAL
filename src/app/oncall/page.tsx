import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { personFromValue } from "@/lib/live/auth";
import { atlasSiteUrl } from "@/lib/atlas/client";
import OnCall from "./OnCall";
import "./oncall.css";

export const metadata = { title: "On-call · Kaval" };

async function Gate() {
  await connection();
  const jar = await cookies();
  const me = personFromValue(jar.get("kaval_session")?.value);
  if (!me) redirect("/login?next=/oncall");
  return <OnCall me={me} atlasUrl={atlasSiteUrl()} />;
}

export default function OnCallPage() {
  return (
    <Suspense fallback={<div className="oc-loading">Opening on-call…</div>}>
      <Gate />
    </Suspense>
  );
}
