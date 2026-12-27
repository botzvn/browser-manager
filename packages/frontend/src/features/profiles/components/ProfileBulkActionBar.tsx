import { useTranslation } from 'react-i18next';
import { Download, Edit3, Eraser, Eye, EyeOff, Loader2, MonitorPlay, Play, Square, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { BlurBaseDialog } from '@/components/BaseDialog';
import { ResponsiveActionButton } from '@/components/ui/responsive-action';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

import type { ElementType } from 'react';

export interface BulkProgress {
  done: number;
  total: number;
}

export interface ProfileBulkActionBarProps {
  bulkProgress?: BulkProgress;
  isBulkProcessing: boolean;
  selectedCount: number;
  onClearData: () => void;
  onClearSelection: () => void;
  onCloseVnc: () => void;
  onDelete: () => void;
  onExport: () => void;
  onOpenVnc: () => void;
  onStart: () => void;
  onStartAndOpenVnc: () => void;
  onStop: () => void;
}

export interface ProfileConfirmDialogsProps {
  clearDataConfirmOpen: boolean;
  deleteConfirmOpen: boolean;
  isBulkProcessing: boolean;
  selectedCount: number;
  onCloseClearDataConfirm: () => void;
  onCloseDeleteConfirm: () => void;
  onConfirmClearData: () => void;
  onConfirmDelete: () => void;
}

interface BulkActionButtonProps {
  disabled?: boolean;
  icon: ElementType;
  label: string;
  progress?: BulkProgress;
  onClick?: () => void;
}


function BulkActionButton({ disabled, icon: Icon, label, progress, onClick }: BulkActionButtonProps) {
  const isActive = disabled && progress;
  const displayLabel = isActive ? `${label} (${progress.done}/${progress.total})` : label;

  return (
    <ResponsiveActionButton
      className="hover:text-primary dark:hover:text-primary h-8 shrink-0 cursor-pointer rounded-lg font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      collapseAt="sm"
      disabled={disabled}
      icon={isActive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      label={displayLabel}
      onClick={onClick}
      size="sm"
      variant="ghost"
    />
  );
}


export function ProfileBulkActionBar({
  bulkProgress,
  isBulkProcessing,
  selectedCount,
  onClearData,
  onClearSelection,
  onCloseVnc,
  onDelete,
  onExport,
  onOpenVnc,
  onStart,
  onStartAndOpenVnc,
  onStop,
}: ProfileBulkActionBarProps) {
  const { t } = useTranslation('profiles');

  return (
    <div className="bg-primary/5 dark:bg-primary/10 border-primary/10 z-10 flex shrink-0 items-center justify-between border-b p-2.5 px-3 text-sm sm:px-6">
      <div className="custom-scrollbar flex items-center gap-1 overflow-x-auto pb-1 sm:gap-2 sm:pb-0">
        <span className="bg-primary text-primary-foreground flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold shadow-sm">
          {selectedCount}
        </span>
        <Button
          className="hover:text-primary dark:hover:text-primary flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          onClick={onClearSelection}
          size="sm"
          variant="ghost"
        >
          {t('list.clearSelection', 'Deselect')}
        </Button>
        <div className="bg-primary/20 mx-2 h-4 w-px dark:bg-slate-600" />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={Play}
          label={t('list.start', 'Start')}
          onClick={onStart}
          progress={bulkProgress}
        />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={Square}
          label={t('list.stop', 'Stop')}
          onClick={onStop}
          progress={bulkProgress}
        />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={Eye}
          label={t('list.openVnc', 'Open Browser')}
          onClick={onOpenVnc}
        />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={EyeOff}
          label={t('list.closeNovnc', 'Close Browser')}
          onClick={onCloseVnc}
        />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={MonitorPlay}
          label={t('list.startAndOpenVnc', 'Start & Open Browser')}
          onClick={onStartAndOpenVnc}
          progress={bulkProgress}
        />
        <BulkActionButton
          disabled={isBulkProcessing}
          icon={Eraser}
          label={t('list.clearData', 'Reset Data (Disk)')}
          onClick={onClearData}
          progress={bulkProgress}
        />
        <BulkActionButton icon={Download} label={t('list.export', 'Export')} onClick={onExport} />
        <BulkActionButton disabled icon={Edit3} label={t('list.modify', 'Modify')} />
      </div>
      <Button
        className="ml-2 h-8 w-8 shrink-0 rounded-lg bg-red-50/50 text-red-500 transition-colors hover:bg-red-500 hover:text-white dark:bg-red-950/20 dark:text-red-400 dark:hover:bg-red-600 dark:hover:text-white"
        onClick={onDelete}
        size="icon"
        variant="ghost"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}


export function ProfileConfirmDialogs({
  clearDataConfirmOpen,
  deleteConfirmOpen,
  isBulkProcessing,
  selectedCount,
  onCloseClearDataConfirm,
  onCloseDeleteConfirm,
  onConfirmClearData,
  onConfirmDelete,
}: ProfileConfirmDialogsProps) {
  const { t } = useTranslation('profiles');

  return (
    <>
      <BlurBaseDialog onClose={onCloseDeleteConfirm} open={deleteConfirmOpen} variant="primary">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-500/10 to-red-500/5 text-red-500 shadow-sm dark:from-red-500/15 dark:to-red-500/5 dark:text-red-400">
            <Trash2 className="h-7 w-7" />
          </div>
          <DialogHeader className="mb-4">
            <DialogTitle className="text-center text-xl">{t('list.confirmDeleteTitle', 'Move to Trash')}</DialogTitle>
            <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              {t('list.confirmDeleteDesc', 'Are you sure you want to move the selected profiles to the trash?')}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Button className="h-11 w-full text-slate-500" onClick={onCloseDeleteConfirm} type="button" variant="ghost">
            {t('list.cancel', 'Cancel')}
          </Button>
          <Button
            className="h-11 w-full bg-gradient-to-r from-red-500 to-rose-600 font-semibold text-white shadow-md shadow-red-500/20 transition-opacity hover:opacity-90"
            onClick={onConfirmDelete}
            type="button"
          >
            {t('list.delete', 'Delete')}
          </Button>
        </div>
      </BlurBaseDialog>

      <BlurBaseDialog onClose={onCloseClearDataConfirm} open={clearDataConfirmOpen} variant="primary">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500/10 to-orange-500/5 text-amber-500 shadow-sm dark:from-amber-500/15 dark:to-orange-500/5 dark:text-amber-400">
            <Eraser className="h-7 w-7" />
          </div>
          <DialogHeader className="mb-4">
            <DialogTitle className="text-center text-xl">
              {t('list.confirmClearDataTitle', 'Clear Browsing Data (Disk)')}
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-center text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              {t(
                'list.confirmClearDataDesc',
                'Are you sure you want to clear browsing data (Cookies, LocalStorage, Cache) for {{count}} selected profile(s)? This will free up disk space.',
                { count: selectedCount },
              )}
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Button
            className="h-11 w-full text-slate-500"
            disabled={isBulkProcessing}
            onClick={onCloseClearDataConfirm}
            type="button"
            variant="ghost"
          >
            {t('list.cancel', 'Cancel')}
          </Button>
          <Button
            className="h-11 w-full bg-gradient-to-r from-amber-500 to-orange-600 font-semibold text-white shadow-md shadow-amber-500/20 transition-opacity hover:opacity-90"
            disabled={isBulkProcessing}
            onClick={onConfirmClearData}
            type="button"
          >
            {isBulkProcessing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eraser className="mr-2 h-4 w-4" />}
            {t('list.clearData', 'Reset Data (Disk)')}
          </Button>
        </div>
      </BlurBaseDialog>
    </>
  );
}
