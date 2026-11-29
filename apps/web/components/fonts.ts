import localFont from "next/font/local";

/**
 * Geist Mono, sans préchargement : il ne sert qu'à des détails (références, chiffres en colonnes), jamais au premier
 * affichage. Le précharger mettait 70 Ko de plus sur le chemin critique de chaque page. Même fichier que
 * `geist/font/mono`, même variable CSS (`--font-geist-mono`).
 */
export const GeistMono = localFont({
  src: "../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  preload: false,
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Roboto Mono", "Menlo", "Monaco", "Liberation Mono", "DejaVu Sans Mono", "Courier New", "monospace"],
  weight: "100 900",
});
