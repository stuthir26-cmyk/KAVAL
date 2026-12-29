/** A diff with added lines in green and removed lines in red. The + and - stay, so colour is never the only sign. */
export default function Diff({ text }: { text: string }) {
  return (
    <pre className="diff mono">
      {text.split("\n").map((line, i) => (
        <span key={i} className={line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx"}>
          {line || " "}
        </span>
      ))}
    </pre>
  );
}
