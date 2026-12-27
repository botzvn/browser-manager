import { clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

import type { ClassValue } from "clsx";

const customTwMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      shadow: [{ shadow: ["border", "border-hover", "border-focus", "outline", "brand-icon", "dropdown"] }],
    },
  },
});


export function cn(...inputs: ClassValue[]) {
  return customTwMerge(clsx(inputs));
}


export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.error("Failed to copy using navigator.clipboard:", err);
    }
  }

  // Fallback to legacy execCommand method
  const textArea = document.createElement("textarea");
  textArea.value = text;

  // Prevent scrolling and make it invisible
  textArea.style.position = "fixed";
  textArea.style.top = "0";
  textArea.style.left = "0";
  textArea.style.width = "2em";
  textArea.style.height = "2em";
  textArea.style.padding = "0";
  textArea.style.border = "none";
  textArea.style.outline = "none";
  textArea.style.boxShadow = "none";
  textArea.style.background = "transparent";

  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();

  try {
    const successful = document.execCommand("copy");
    document.body.removeChild(textArea);
    if (successful) return true;
    throw new Error("execCommand('copy') failed");
  } catch (err) {
    console.error("Failed to copy using fallback method:", err);
    document.body.removeChild(textArea);
    return false;
  }
}
