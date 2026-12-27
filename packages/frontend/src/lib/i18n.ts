import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import resourcesToBackend from "i18next-resources-to-backend";
import LanguageDetector from "i18next-browser-languagedetector";

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .use(
    resourcesToBackend((language: string, namespace: string) => {
      return import(`../locales/${language}/${namespace}.json`);
    }),
  )
  .init({
    debug: false,
    defaultNS: "common",
    fallbackLng: "vi",
    load: "languageOnly",
    detection: {
      lookupLocalStorage: "i18nextLng",
      caches: ["localStorage"],
      order: ["localStorage", "navigator"],
    },
    interpolation: {
      escapeValue: false,
    },
    ns: ["common", "sidebar", "profiles", "groups", "extensions", "proxy"],
    supportedLngs: ["vi", "en"],
  });

export default i18n;
