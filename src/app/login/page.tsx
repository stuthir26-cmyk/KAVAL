import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import Brand from "@/components/Brand";
import LoginForm from "@/components/LoginForm";
import { accessCodes, personFromValue } from "@/lib/live/auth";

export const metadata = { title: "Sign in · Kaval" };

async function Access() {
  await connection();
  const jar = await cookies();
  if (personFromValue(jar.get("kaval_session")?.value)) redirect("/workspace");
  return <LoginForm configured={accessCodes().length > 0} />;
}

export default function LoginPage() {
  return (
    <main className="k-auth">
      <header className="k-nav k-wrap">
        <Brand />
        <Link className="btn btn-quiet" href="/">
          <ArrowLeft size={16} />
          Back to home
        </Link>
      </header>
      <div className="k-auth-body">
        <Suspense fallback={<div className="k-login-card">Checking your session…</div>}>
          <Access />
        </Suspense>
      </div>
    </main>
  );
}
