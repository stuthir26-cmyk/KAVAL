import Image from "next/image";
import Link from "next/link";
import { Activity, ArrowRight, ArrowUpRight, Plus } from "lucide-react";
import Brand from "@/components/Brand";
import { ReplayProvider, ReplayTrigger, SampleMap } from "@/components/ReplayPreview";
import { Workflow } from "@/components/Workflow";
import signal from "./signal.webp";

const questions = [
  [
    "What can I try without signing in?",
    "Every replay is open. Choose an incident, scrub through the timeline and run a read-only investigation. Changes in the demo are simulated.",
  ],
  [
    "How does Kaval test a possible cause?",
    "Kaval checks the order of failures, follows calls between services and compares the explanation with logs, traces and metrics. Open a citation to inspect the underlying signal.",
  ],
  [
    "What happens if Gemini is unavailable?",
    "Kaval uses a rule-based ranking and labels the result. You can still inspect the service map and the available evidence.",
  ],
  [
    "Can Kaval change a live service?",
    "Only a team member with the approver role can authorize a supported change in live mode. Each decision is recorded in the audit log.",
  ],
  [
    "Where do I get an access code?",
    "Ask the person who manages your Kaval deployment for a viewer or approver code. The public demo works without one.",
  ],
];

export default function Home() {
  return (
    <div className="k-home">
      <header className="k-mast">
        <nav className="k-nav k-wrap" aria-label="Main">
          <Brand />
          <div className="k-sections">
            <a href="#workflow">How it works</a>
            <a href="#map">Incident replay</a>
            <a href="#faq">FAQ</a>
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
              <div className="k-eyebrow">
                <Activity size={18} />
                AI incident investigation
              </div>
              <h1>
                From alert to
                <br />
                <span>root cause.</span>
              </h1>
              <p>Kaval traces failures across your services, tests possible causes, and shows you the evidence behind each finding.</p>
              <div className="k-cta">
                <Link className="btn btn-primary btn-lg" href="/workspace?incident=S04">
                  Explore demo <ArrowRight size={18} />
                </Link>
                <ReplayTrigger />
              </div>
            </div>
            <div className="k-art" aria-hidden="true">
              <Image src={signal} alt="" sizes="(max-width: 760px) 90vw, (max-width: 1440px) 46vw, 650px" preload placeholder="blur" />
              <svg className="k-trace" viewBox="0 0 600 600" fill="none">
                <path d="M425 162L500 87H624M176 362L66 472H-48" stroke="currentColor" strokeWidth="1" />
                {[
                  [425, 162],
                  [176, 362],
                ].map(([x, y]) => (
                  <g key={x} transform={`translate(${x} ${y})`}>
                    <circle r="5" fill="#ffad54" stroke="#140b00" strokeWidth="1.5" />
                    <circle r="11" stroke="#ffba64" />
                  </g>
                ))}
              </svg>
              <span className="k-tag tag-origin">
                Redis cart <small>02:14:00</small>
              </span>
              <span className="k-tag tag-effect">
                Checkout <small>02:14:30</small>
              </span>
            </div>
          </section>
          <Workflow />
          <section className="k-sample k-wrap" id="map" aria-label="Interactive incident replay">
            <SampleMap />
          </section>
        </ReplayProvider>
        <section className="k-faq k-wrap" id="faq">
          <div>
            <span className="k-eyebrow">FAQ</span>
            <h2>Common questions</h2>
          </div>
          <div>
            {questions.map(([q, answer]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={19} />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className="k-wrap">
        <Brand />
        <Link href="/login">
          Team sign in <ArrowRight size={16} />
        </Link>
        <Link href="/workspace">
          Workspace <ArrowUpRight size={16} />
        </Link>
      </footer>
    </div>
  );
}
