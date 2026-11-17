import localFont from "next/font/local";

export const display = localFont({
  variable: "--font-bricolage",
  display: "swap",
  src: [
    { path: "../fonts/bricolage-grotesque-latin-600-normal.woff2", weight: "600" },
    { path: "../fonts/bricolage-grotesque-latin-700-normal.woff2", weight: "700" },
    { path: "../fonts/bricolage-grotesque-latin-800-normal.woff2", weight: "800" },
  ],
});

export const sans = localFont({
  variable: "--font-instrument",
  display: "swap",
  src: [
    { path: "../fonts/instrument-sans-latin-400-normal.woff2", weight: "400" },
    { path: "../fonts/instrument-sans-latin-400-italic.woff2", weight: "400", style: "italic" },
    { path: "../fonts/instrument-sans-latin-500-normal.woff2", weight: "500" },
    { path: "../fonts/instrument-sans-latin-600-normal.woff2", weight: "600" },
  ],
});

export const mono = localFont({
  variable: "--font-jetbrains",
  display: "swap",
  src: [
    { path: "../fonts/jetbrains-mono-latin-400-normal.woff2", weight: "400" },
    { path: "../fonts/jetbrains-mono-latin-500-normal.woff2", weight: "500" },
  ],
});
