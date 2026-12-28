import Link from "next/link";

export function Mark() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <path d="M3 3h6.5v26H3zM21 3h8L17 16l-6-1zM10.8 18l7.4.8L29 29h-8z" />
    </svg>
  );
}

export default function Brand() {
  return (
    <Link className="k-brand" href="/" aria-label="Kaval home">
      <Mark />
      Kaval
    </Link>
  );
}
