// ---------------------------------------------------------------------------
// Language context, extracted from src/App.tsx.
//
// It lives here rather than in App.tsx so that pages OUTSIDE the App.tsx
// monolith (the loading scanner, and whatever follows it) can translate their
// own strings without importing from App.tsx — which would be a circular
// import, since App.tsx has to import those pages to route to them.
//
// The behaviour is unchanged: `t(key, fallback)` looks up the active language,
// falls back to English, then to the caller's fallback, then to the key itself.
// ---------------------------------------------------------------------------

import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";

import { TRANSLATIONS } from "./translations";
import { dictToUzCyrillic } from "./uzCyrillic";

// Uzbek is Latin on the site and Cyrillic in the weaving department, which
// reads it through UzCyrillicScope. Both come from the one Latin dictionary.
const DICTS: Record<string, Record<string, string>> = {
  en: TRANSLATIONS.en,
  uz: TRANSLATIONS.uz,
  "uz-cyrl": dictToUzCyrillic(TRANSLATIONS.uz),
};

export const LangContext = createContext<{ lang: string; setLang: (l: string) => void }>({
  lang: "en",
  setLang: () => {},
});

export function useT() {
  const { lang } = useContext(LangContext);
  return (key: string, fallback?: string): string =>
    DICTS[lang]?.[key] || DICTS.en[key] || fallback || key;
}

// Everything inside is in Uzbek Cyrillic, whichever language is chosen.
export function UzCyrillicScope({ children }: { children: ReactNode }) {
  const { setLang } = useContext(LangContext);
  const value = useMemo(() => ({ lang: "uz-cyrl", setLang }), [setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}
