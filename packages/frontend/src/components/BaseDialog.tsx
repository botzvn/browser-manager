import * as React from "react";

import { XIcon } from "lucide-react";

import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent } from "./ui/dialog";

interface BlurBaseDialogProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  variant?: "primary" | "amber" | "destructive";
  showCloseButton?: boolean;
}


export function BlurBaseDialog({ children, onClose, open, showCloseButton = false, variant = "primary" }: BlurBaseDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent className="max-w-md overflow-hidden border-0 p-0 shadow-2xl sm:max-w-md dark:ring-slate-700" showCloseButton={false} initialFocus={false}>
        <div className="relative overflow-hidden">
          <div className={`absolute -top-10 -right-10 h-40 w-40 rounded-full blur-3xl ${variant === "destructive" ? "bg-red-500/15" : variant === "amber" ? "bg-amber-500/15" : "bg-primary/15"}`} />
          <div className={`absolute -bottom-10 -left-10 h-40 w-40 rounded-full blur-3xl ${variant === "destructive" ? "bg-red-500/8" : variant === "amber" ? "bg-amber-500/8" : "bg-primary/8"}`} />

          <div className="relative px-6 pt-6 pb-5">
            {showCloseButton && (
              <DialogClose render={<Button variant="ghost" className="absolute top-4 right-4 h-7 w-7 rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" size="icon-sm" />}>
                <XIcon className="h-4 w-4" />
              </DialogClose>
            )}
            {children}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
