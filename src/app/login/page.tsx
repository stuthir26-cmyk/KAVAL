import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import Brand from "@/components/Brand";
import StackArt from "@/components/StackArt";
import LoginForm from "@/components/LoginForm";
import PasswordForm from "@/components/PasswordForm";
import { accessCodes, personFromValue, users } from "@/lib/live/auth";

export const metadata = { title: "Sign in · Kaval" };

async function Access() {
  await connection();
  const jar = await cookies();
  if (personFromValue(jar.get("kaval_session")?.value)) redirect(users().length ? "/oncall" : "/workspace");
  if (users().length) return <PasswordForm />;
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
      <div className="k-auth-body k-wrap">
        <div className="k-auth-scene">
          <StackArt />
          <Link href="/workspace?incident=S04">
            Replay the checkout incident <ArrowUpRight size={15} />
          </Link>
        </div>
        <Suspense fallback={<div className="k-login-card">Checking your session…</div>}>
          <Access />
        </Suspense>
      </div>
    </main>
  );
}
