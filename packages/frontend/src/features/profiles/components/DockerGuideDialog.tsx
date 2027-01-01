import React from "react";
import { useState } from "react";

import { Copy, Terminal } from "lucide-react";

import { copyToClipboard } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog";

interface DockerGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}


export function DockerGuideDialog({ onOpenChange, open }: DockerGuideDialogProps) {
  const [copied, setCopied] = useState(false);
  const command = "BOTZVN_WORKER_URL=http://127.0.0.1:18085 pnpm dev:api";

  const handleCopy = async () => {
    try {
      await copyToClipboard(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("Failed to copy", error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Terminal className="text-primary h-5 w-5" />
            Browser Worker Required
          </DialogTitle>
          <DialogDescription className="text-foreground pt-2 text-sm leading-relaxed">
            Core runs as a control plane and delegates Chromium execution to a browser worker.
            <br />
            Start your browser-worker container and configure BOTZVN_WORKER_URL.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2 pt-2 pb-4">
          <p className="text-muted-foreground text-sm font-medium">Example configuration:</p>
          <div className="bg-muted flex items-center gap-2 rounded-md px-3 py-2">
            <code className="flex-1 font-mono text-sm">{command}</code>
            <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-foreground h-8 w-8" onClick={handleCopy} title="Copy command">
              {copied ? <span className="text-xs font-medium text-green-600">Copied</span> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
