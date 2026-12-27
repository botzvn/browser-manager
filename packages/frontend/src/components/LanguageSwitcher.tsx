import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { GBFlag, VNFlag } from "@/components/icons";


export function LanguageSwitcher() {
  const { i18n } = useTranslation("common");
  const isVi = (i18n.resolvedLanguage ?? "vi").toLowerCase().startsWith("vi");

  const toggleLanguage = () => {
    void i18n.changeLanguage(isVi ? "en" : "vi");
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      className="flex h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      onClick={toggleLanguage}
      title={isVi ? "Switch to English" : "Chuyển sang Tiếng Việt"}
    >
      {isVi ? <VNFlag className="h-3.5 w-5 rounded-sm object-cover" /> : <GBFlag className="h-3.5 w-5 rounded-sm object-cover" />}
      <span className="text-xs font-semibold uppercase">{isVi ? "VI" : "EN"}</span>
    </Button>
  );
}
