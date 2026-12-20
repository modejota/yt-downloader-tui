import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import type { Language } from "@/domain/config";
import en from "@/i18n/locales/en.json";
import es from "@/i18n/locales/es.json";

type SupportedLanguage = Exclude<Language, "system">;

/** Recursive dot-path keys derived directly from `en.json` for compile-time key safety. */
type NestedKeyOf<Obj> = {
  [Key in keyof Obj & string]: Obj[Key] extends Record<string, unknown>
    ? `${Key}.${NestedKeyOf<Obj[Key]>}`
    : Key;
}[keyof Obj & string];

export type TranslationKey = NestedKeyOf<typeof en>;

/** The OS locale, narrowed to a supported language (English otherwise). */
function detectSystemLanguage(): SupportedLanguage {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();

  return locale.startsWith("es") ? "es" : "en";
}

function resolveLanguage(language: Language): SupportedLanguage {
  return language === "system" ? detectSystemLanguage() : language;
}

// Resources are static and inline, so this is ready to use synchronously right after this module loads.
void i18next.use(initReactI18next).init({
  resources: { en: { translation: en }, es: { translation: es } },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  initAsync: false,
});

export function applyLanguageSync(language: Language): void {
  void i18next.changeLanguage(resolveLanguage(language));
}

export async function applyLanguage(language: Language): Promise<void> {
  await i18next.changeLanguage(resolveLanguage(language));
}

export { i18next as i18n };
