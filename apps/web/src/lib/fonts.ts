import localFont from "next/font/local";

// Variable (wght 600-800 + optical size 12-96). The opsz axis narrows the letterforms at
// display sizes; browsers apply it automatically (font-optical-sizing: auto).
export const display = localFont({
  variable: "--font-bricolage",
  display: "swap",
  src: [{ path: "../fonts/bricolage-grotesque-latin-opsz-wght-variable.woff2", weight: "600 800", style: "normal" }],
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
