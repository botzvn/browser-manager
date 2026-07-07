import * as React from "react";

import { Input as InputPrimitive } from "@base-ui/react/input";

import { cn } from "@/lib/utils";

const inputSizeClasses = { sm: "h-8", default: "h-9", lg: "h-10" } as const;

function Input({ className, type, size = "default", ...props }: Omit<React.ComponentProps<"input">, "size"> & { size?: "sm" | "default" | "lg" }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        `flex ${inputSizeClasses[size]} file:text-foreground shadow-border focus-within:shadow-border-focus focus-visible:shadow-border-focus w-full min-w-0 rounded-lg border-0 bg-white px-3 py-2 text-sm transition-shadow outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:font-medium placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800`,
        `[&_input]:h-full [&_input]:w-full [&_input]:border-none [&_input]:bg-transparent [&_input]:p-0 [&_input]:outline-none`,
        className,
      )}
      {...props}
    />
  );
}

export { Input };
