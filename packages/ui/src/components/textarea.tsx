import * as React from "react";

import { cn } from "../lib/utils";


function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  const isBare =
    typeof className === "string" &&
    (/\bshadow-none\b/.test(className) || /\bbg-transparent\b/.test(className));

  return (
    <textarea
      className={cn(
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 flex field-sizing-content min-h-16 w-full rounded-lg border-0 px-3 py-2 text-sm leading-relaxed transition-shadow outline-none placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2",
        !isBare && "shadow-border focus-within:shadow-border-focus focus-visible:shadow-border-focus bg-white dark:bg-slate-800",
        className,
      )}
      data-slot="textarea"
      {...props}
    />
  );
}

export { Textarea };
