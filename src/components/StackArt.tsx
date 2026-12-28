// Isometric illustration of the three stages in the S04 cascade.
const layers = [
  { service: "REDIS", time: "02:14:00", y: 444, x: 450, dy: 42, color: "#ffb348" },
  { service: "CART", time: "02:14:15", y: 280, x: 14, dy: -59, color: "#f5c57e" },
  { service: "CHECKOUT", time: "02:14:30", y: 116, x: 464, dy: -60, color: "#ded9c9" },
];
const cells = [-96, -64, -32, 0, 32, 64, 96];
const traces = [
  "M26 0H98L124 -26H150",
  "M19 -5H68L103 -40H118",
  "M8 -10H57L82 -35H101",
  "M14 8H86L102 24H145",
  "M5 15H68L100 47H106",
  "M5 22H41L78 59",
];
const chips = [
  [-104, 8],
  [-72, 40],
  [-88, -28],
  [10, 58],
  [65, 30],
  [90, -18],
  [48, -50],
];

function Chip({ x, y, size, lit }: { x: number; y: number; size: number; lit: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`} strokeLinejoin="round" stroke={lit ? "#ffca77" : "#82847e"} strokeWidth="1">
      <path d="M-28 0L0 -14L28 0V10L0 24L-28 10Z" fill={lit ? "#b46316" : "#262a2b"} />
      <path d="M0 14L28 0V10L0 24Z" fill={lit ? "#f29b31" : "#393e3f"} />
      <path d="M-28 0L0 -14L28 0L0 14Z" fill={lit ? "url(#chip-top)" : "#464b4b"} />
      <path d="M-20 0L0 -10L20 0L0 10Z" fill="none" opacity=".6" />
    </g>
  );
}

export default function StackArt() {
  return (
    <svg
      className="k-stack"
      viewBox="0 0 640 568"
      role="img"
      aria-label="Synthetic incident S04. A Redis delay at 02:14:00 reached Cart 15 seconds later and Checkout after 30 seconds."
    >
      <defs>
        <linearGradient id="plate" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#2e3336" />
          <stop offset=".48" stopColor="#232729" />
          <stop offset="1" stopColor="#191b1e" />
        </linearGradient>
        <linearGradient id="chip-top" x2="1" y2="1">
          <stop stopColor="#fff1b9" />
          <stop offset=".65" stopColor="#ffb33f" />
          <stop offset="1" stopColor="#da6b16" />
        </linearGradient>
        <radialGradient id="aura">
          <stop stopColor="#ff9a1e" stopOpacity=".54" />
          <stop offset="1" stopColor="#e78c22" stopOpacity="0" />
        </radialGradient>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r=".9" fill="#999b95" fillOpacity=".4" />
        </pattern>
        <radialGradient id="fade">
          <stop offset=".55" stopColor="white" />
          <stop offset="1" stopColor="black" />
        </radialGradient>
        <mask id="fade-out">
          <rect width="640" height="568" fill="url(#fade)" />
        </mask>
        <path id="tile" d="M-209 -4L-9 -104Q0 -109 9 -104L209 -4Q217 0 209 4L9 104Q0 109 -9 104L-209 4Q-217 0 -209 -4Z" />
      </defs>
      <g mask="url(#fade-out)">
        <rect width="640" height="568" fill="url(#dots)" />
        {Array.from({ length: 19 }, (_, i) => (
          <path key={i} stroke="#9c9c8b" strokeOpacity=".085" d={`M0 ${i * 48 - 320}l640 320M0 ${i * 48}l640 -320`} />
        ))}
      </g>
      <ellipse cx="320" cy="429" rx="308" ry="136" fill="url(#aura)" opacity=".34" />
      {layers.map(({ service, y, color }, i) => (
        <g transform={`translate(320 ${y})`} key={service}>
          {i > 0 &&
            [-188, -122, 0, 122, 188].map((x) => (
              <path key={x} d={`M${x} ${106 - Math.abs(x) / 2}v164`} stroke={x === 0 ? "#ffb755" : "#777a77"} strokeDasharray="3 5" />
            ))}
          <use href="#tile" y="16" fill="none" stroke={color} strokeOpacity=".32" strokeDasharray="4 5" />
          <path
            d="M-213 0v8q0 3 5 5l199 100q9 5 18 0l199-100q5-2 5-5V0"
            fill={i === 0 ? "#673c19" : "#23272a"}
            stroke={color}
            strokeOpacity=".65"
          />
          <use href="#tile" fill="url(#plate)" fillOpacity=".96" stroke={color} strokeOpacity={i === 0 ? 1 : 0.75} />
          <use href="#tile" transform="scale(.935)" fill="none" stroke={color} strokeWidth=".75" opacity=".42" />
          {cells.map((n) => (
            <path key={n} d={`M${n - 96} ${n / 2 + 48}l192 -96M${96 - n} ${n / 2 + 48}l-192 -96`} stroke={color} opacity=".115" />
          ))}
          {i === 0 && <ellipse rx="187" ry="88" fill="url(#aura)" opacity=".46" />}
          {[1, -1].map((dir) => (
            <g key={dir} transform={`scale(${dir} ${dir})`} fill="none">
              {traces.map((d, n) => (
                <path
                  key={n}
                  d={d}
                  stroke={n % 3 === i ? "#ffb64a" : color}
                  strokeWidth={n % 3 === i ? 1.8 : 1}
                  opacity={n % 3 === i ? 1 : 0.46}
                />
              ))}
            </g>
          ))}
          {chips.map(([x, cy], j) => (
            <Chip x={x} y={cy - 5} key={x} size={j % 3 === 0 ? 0.6 : 0.42} lit={i === 1 && j === 1} />
          ))}
          <ellipse rx="92" ry="56" fill="url(#aura)" opacity={i === 0 ? 1 : 0.52} />
          <Chip x={0} y={-21} size={1.6} lit={i < 2} />
          <path d="M-13 -21l13 -6 13 6 -13 6z" fill={i === 2 ? "#ffd58b" : "#fff4c8"} />
          {Array.from({ length: 8 }, (_, k) => (
            <path key={k} d={`M${-178 + k * 5} ${23 + k * 2.5}v4`} stroke={color} strokeWidth="2" />
          ))}
          {[-172, -163, -154, 154, 163, 172].map((x) => (
            <circle key={x} cx={x} cy={81 - Math.abs(x) / 2} r="2" fill={color} />
          ))}
        </g>
      ))}
      {layers.map(({ service, y, x, dy, color, time }, i) => {
        const left = i === 1;
        const px = left ? 158 : 482,
          py = y + (i === 0 ? 18 : -23);
        const tx = left ? x + 92 : x + 8,
          ty = y + dy;
        return (
          <g key={service} fill={color} fontFamily="var(--font-mono)" fontSize="12">
            <path d={`M${px} ${py}L${left ? 122 : 540} ${ty}H${left ? 108 : 564}`} stroke={color} fill="none" />
            <circle cx={px} cy={py} r="3" />
            <circle cx={px} cy={py} r="7" stroke={color} fill="none" opacity=".5" />
            <text x={left ? tx - 8 : 548} y={ty - 10} textAnchor={left ? "end" : "start"} letterSpacing="1.4">
              {service}
            </text>
            <text x={left ? tx - 8 : 548} y={ty + 18} textAnchor={left ? "end" : "start"} fill="#b7b2a8">
              {time}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
