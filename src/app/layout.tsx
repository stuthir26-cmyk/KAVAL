import type { Metadata, Viewport } from "next";
import "@fontsource-variable/geist";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./globals.css";
import "./experience.css";
import "./public.css";

export const metadata: Metadata = {
  title: "Kaval",
  description: "Incident investigator that rules suspects out and cites the telemetry behind every claim.",
};

export const viewport: Viewport = { themeColor: "#090a0c", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
