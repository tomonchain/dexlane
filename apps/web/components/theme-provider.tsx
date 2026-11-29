"use client";

import { ThemeProvider as NextThemes } from "next-themes";
import type { ReactNode } from "react";

/**
 * Le thème clair, sombre ou système (next-themes). À part du sélecteur (theme.tsx), qui traduit ses libellés : une page
 * qui ne pose que le thème ne charge pas le dictionnaire de l'interface.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemes attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}
