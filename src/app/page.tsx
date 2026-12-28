import Link from "next/link";
import { ArrowRight, ArrowUpRight, GitFork, ScanSearch, ShieldCheck } from "lucide-react";
import Brand from "@/components/Brand";
import StackArt from "@/components/StackArt";
import { ReplayProvider, ReplayTrigger, SampleMap } from "@/components/ReplayPreview";

const steps = [
  { icon: GitFork, title: "Trace the failure", body: "Follow requests across services and see which signal changed first." },
  {
    icon: ScanSearch,
    title: "Test the suspects",
    body: "Gemini proposes possible causes. Kaval checks each one against logs, metrics and traces.",
  },
  {
    icon: ShieldCheck,
    title: "Review the fix",
    body: "Inspect the evidence and the proposed change. An engineer decides whether it goes ahead.",
  },
];

export default function Home() {
  return (
    <div className="k-home">
      <header className="k-mast">
        <nav className="k-nav k-wrap" aria-label="Main">
          <Brand />
          <div className="k-sections">
            <a href="#workflow">How it works</a>
            <a href="#map">Service map</a>
          </div>
          <div className="k-actions">
            <Link className="btn btn-quiet" href="/login">
              Sign in
            </Link>
            <Link className="btn k-outline" href="/workspace">
              Open workspace <ArrowUpRight size={16} />
            </Link>
          </div>
        </nav>
      </header>
      <main>
        <ReplayProvider>
          <section className="k-hero k-wrap">
            <div className="k-intro">
              <span className="k-eyebrow">AI incident investigation</span>
              <h1>
                Find the cause.
                <br />
                <span>Show the proof.</span>
              </h1>
              <p>Kaval traces failures across your services, tests competing explanations and shows the evidence behind each finding.</p>
              <div className="k-cta">
                <Link className="btn btn-primary btn-lg" href="/workspace?incident=S04">
                  Explore demo <ArrowRight size={18} />
                </Link>
                <ReplayTrigger />
              </div>
            </div>
            <StackArt />
          </section>
          <section className="k-steps k-wrap" id="workflow" aria-label="How it works">
            {steps.map(({ title, body, icon: Icon }) => (
              <div key={title}>
                <Icon size={24} strokeWidth={1.6} />
                <h2>{title}</h2>
                <p>{body}</p>
              </div>
            ))}
          </section>
          <section className="k-sample k-wrap" id="map">
            <span className="k-eyebrow">S04 · Synthetic replay</span>
            <div className="k-sample-head">
              <div>
                <h2>Why did checkout slow down?</h2>
                <p>Press play to follow the failure. Select a service to inspect its signals.</p>
              </div>
              <Link className="btn k-outline" href="/workspace?incident=S04">
                Investigate S04 <ArrowUpRight size={16} />
              </Link>
            </div>
            <SampleMap />
          </section>
        </ReplayProvider>
      </main>
      <footer className="k-wrap">
        <Brand />
        <Link href="/login">
          Team sign in <ArrowRight size={16} />
        </Link>
      </footer>
    </div>
  );
}
