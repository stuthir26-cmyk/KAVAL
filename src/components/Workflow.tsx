import { Check, GitFork, ScanSearch, ShieldCheck } from "lucide-react";

const steps = [
  { icon: GitFork, title: "Trace the failure", body: "Follow requests across services to see which signal changed first." },
  { icon: ScanSearch, title: "Test each cause", body: "Kaval tests explanations from Gemini against your logs, metrics, and traces." },
  { icon: ShieldCheck, title: "Approve the fix", body: "Review the evidence and proposed change. Your team decides what runs." },
];

// Three diagrams share a single grid and connect left to right.
function Schematic({ index }: { index: number }) {
  return (
    <svg className="k-schematic" viewBox="0 0 300 88" fill="none" aria-hidden="true">
      {index === 0 && (
        <>
          <path
            d="M0 44H74C113 44 95 14 139 14H188C230 14 200 44 257 44H300M69 44C116 44 92 74 139 74H191C229 74 189 44 257 44"
            stroke="#42464e"
          />
          <path className="hot" d="M0 44H300" />
          {[
            [64, 44],
            [137, 14],
            [137, 44],
            [137, 74],
            [228, 44],
          ].map(([x, y]) => (
            <g key={x + "-" + y} transform={`translate(${x} ${y})`}>
              <rect
                x="-9"
                y="-9"
                width="18"
                height="18"
                rx="4"
                stroke={y === 44 ? "#ed8c2c" : "#505258"}
                fill={y === 44 ? "#391f0b" : "#191a1d"}
              />
              <rect x="-3" y="-3" width="6" height="6" rx="1.5" fill={y === 44 ? "#ffb95b" : "#63666c"} />
            </g>
          ))}
        </>
      )}
      {index === 1 && (
        <>
          {Array.from({ length: 49 }, (_, n) => {
            const height = 4 + Math.pow(Math.sin(n * 1.7), 2) * (6 + Math.max(0, 1 - Math.abs(25 - n) / 14) * 60);
            return (
              <line
                key={n}
                x1={6 + n * 6}
                x2={6 + n * 6}
                y1={44 - height / 2}
                y2={44 + height / 2}
                strokeWidth="2.5"
                strokeLinecap="round"
                stroke={n > 16 && n < 32 ? "#f99839" : "#53545b"}
              />
            );
          })}
          <path d="M126 8H113V80H126M173 8H186V80H173" stroke="#ffcb8b" strokeWidth="1.5" />
        </>
      )}
      {index === 2 && (
        <>
          {[14, 29, 44, 59, 74].map((y) => (
            <path key={y} d={`M0 ${y}H69C102 ${y} 92 44 131 44H178C209 44 202 ${y} 233 ${y}H300`} stroke="#3b3c40" />
          ))}
          <path className="hot" d="M0 44H300" />
          <g transform="translate(150 44)">
            <circle r="32" stroke="#6c4825" strokeDasharray="2 4" />
            <rect x="-21" y="-21" width="42" height="42" rx="12" fill="#281c0e" stroke="#e59438" />
            <Check x="-11" y="-11" size="22" stroke="#ffb04d" strokeWidth={2.5} />
          </g>
        </>
      )}
    </svg>
  );
}

export function Workflow() {
  return (
    <section className="k-steps k-wrap" id="workflow" aria-label="How it works">
      {steps.map(({ icon: Icon, title, body }, index) => (
        <article key={title}>
          <Schematic index={index} />
          <h2>
            <Icon size={19} />
            {title}
          </h2>
          <p>{body}</p>
        </article>
      ))}
    </section>
  );
}
