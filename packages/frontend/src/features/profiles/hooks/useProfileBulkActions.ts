import { useRef, useState } from 'react';

import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

import { handleApiError } from '@/lib/error-handler';
import { getAdaptiveConcurrency, runConcurrent } from '@/lib/pLimit';

import { useAppStore } from '../store';
import { remoteViewerManager } from '../utils/RemoteViewerManager';
import { clearProfileData, createProfile as createProfileApi, setProfileCookies } from '../api';

import type { ChangeEvent } from 'react';
import type { CreateProfilePayload, ProfileData } from '../types';

const BULK_CONCURRENCY_LIMIT = 5;
const DEFAULT_PLATFORM_URL = 'https://bot.sannysoft.com/';
const DEFAULT_SCREEN_SIZE = { height: 768, width: 1365 };
const CREATE_LIMIT_ERROR_CODE = 'ERR_0X20_21';
const RUN_LIMIT_ERROR_CODE = 'ERR_0X20_27';

export interface BulkProgress {
  done: number;
  total: number;
}

export interface BulkVncResultItem {
  error?: string;
  id: string;
  name: string;
  status: 'opened' | 'already_open' | 'failed' | 'blocked';
}

export interface UseProfileBulkActionsParams {
  selectedProfiles: string[];
  deleteProfiles: (ids: string[]) => Promise<void>;
  loadProfiles: () => Promise<void>;
  loadTrashProfiles: () => Promise<void>;
  startProfile: (id: string) => Promise<void>;
  stopProfile: (id: string) => Promise<void>;
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}


function getErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const data = isRecord(error.data) ? error.data : undefined;
  const nestedError = data && isRecord(data.error) ? data.error : undefined;
  const candidate = nestedError?.code ?? data?.code ?? error.code;

  return typeof candidate === 'string' ? candidate : undefined;
}


function getSelectedProfileItems(selectedIds: string[]): ProfileData[] {
  const selectedIdSet = new Set(selectedIds);

  return useAppStore.getState().profiles.filter((profile) => selectedIdSet.has(profile.id));
}


function toImportedProfileEntry(
  rawItem: unknown,
  defaultName: string,
): { cookies: unknown[] | null; payload: CreateProfilePayload } {
  const item = isRecord(rawItem) ? rawItem : {};
  const rawFingerprint = isRecord(item.fingerprint) ? item.fingerprint : undefined;
  const rawScreen = isRecord(item.screen) ? item.screen : DEFAULT_SCREEN_SIZE;

  const rawStartupArgs = Array.isArray(item.startup_args)
    ? item.startup_args
    : Array.isArray(item.launchArgs)
      ? item.launchArgs
      : [];

  const payload: CreateProfilePayload = {
    browser_type: typeof item.browser_type === 'string' ? item.browser_type : undefined,
    fingerprint: rawFingerprint ?? { screen: rawScreen },
    group_id: typeof item.group_id === 'string' ? item.group_id : undefined,
    name: typeof item.name === 'string' && item.name.trim().length > 0 ? item.name : defaultName,
    notes: typeof item.notes === 'string' ? item.notes : '',
    os: typeof item.os === 'string' ? item.os : undefined,
    performance_mode: item.performance_mode as CreateProfilePayload['performance_mode'],
    platform_url:
      typeof item.platform_url === 'string' && item.platform_url.length > 0
        ? item.platform_url
        : typeof item.url === 'string' && item.url.length > 0
          ? item.url
          : DEFAULT_PLATFORM_URL,
    proxy_host: typeof item.proxy_host === 'string' ? item.proxy_host : undefined,
    proxy_password: typeof item.proxy_password === 'string' ? item.proxy_password : undefined,
    proxy_port: typeof item.proxy_port === 'number' ? item.proxy_port : undefined,
    proxy_reset_url: typeof item.proxy_reset_url === 'string' ? item.proxy_reset_url : undefined,
    proxy_type: typeof item.proxy_type === 'string' ? item.proxy_type : undefined,
    proxy_username: typeof item.proxy_username === 'string' ? item.proxy_username : undefined,
    resource_saving_mode: item.resource_saving_mode as CreateProfilePayload['resource_saving_mode'],
    startup_args: rawStartupArgs.filter((arg): arg is string => typeof arg === 'string'),
    tags: typeof item.tags === 'string' ? item.tags : '',
  };

  return {
    payload,
    cookies: Array.isArray(item.cookies) ? item.cookies : null,
  };
}


export function useProfileBulkActions(params: UseProfileBulkActionsParams) {
  const { deleteProfiles, loadProfiles, loadTrashProfiles, selectedProfiles, startProfile, stopProfile } = params;
  const { t } = useTranslation('profiles');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [limitType, setLimitType] = useState<'create' | 'run'>('create');
  const [showLimitDialog, setShowLimitDialog] = useState(false);
  const [resultsDialogOpen, setResultsDialogOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [clearDataConfirmOpen, setClearDataConfirmOpen] = useState(false);
  const [bulkVncResults, setBulkVncResults] = useState<BulkVncResultItem[]>([]);
  const [bulkLoading, setBulkLoading] = useState<BulkProgress | false>(false);

  const handleActionError = (error: unknown, fallbackMessage: string) => {
    const errorCode = getErrorCode(error);
    if (errorCode === CREATE_LIMIT_ERROR_CODE || errorCode === RUN_LIMIT_ERROR_CODE) {
      setLimitType(errorCode === RUN_LIMIT_ERROR_CODE ? 'run' : 'create');
      setShowLimitDialog(true);

      return;
    }

    handleApiError(error, fallbackMessage);
  };

  const handleBulkOpenVnc = () => {
    const runningProfiles = getSelectedProfileItems(selectedProfiles).filter((profile) => profile.status === 'running');
    if (runningProfiles.length === 0) {
      handleApiError(t('list.noRunningSelected', 'Please select running profiles to open browser'));

      return;
    }

    const openResults = remoteViewerManager.openMany(runningProfiles);
    setBulkVncResults(openResults);
    setResultsDialogOpen(true);
  };

  const handleBulkCloseVnc = () => {
    if (selectedProfiles.length === 0) {
      return;
    }

    for (const profileId of selectedProfiles) {
      remoteViewerManager.close(profileId);
    }
  };

  const handleBulkStartAndOpenVnc = async () => {
    const targetProfiles = getSelectedProfileItems(selectedProfiles);
    if (targetProfiles.length === 0) {
      return;
    }

    setBulkLoading({ done: 0, total: targetProfiles.length });
    try {
      const openResults = await remoteViewerManager.startAndOpenMany(targetProfiles, startProfile, (done, total) => {
        setBulkLoading({ done, total });
      });

      setBulkVncResults(openResults);
      setResultsDialogOpen(true);
    } catch (error: unknown) {
      console.error('Bulk start & open failed:', error);
      handleActionError(error, t('list.bulkStartFailed', 'Failed to start profiles'));
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkStart = async () => {
    const total = selectedProfiles.length;
    if (total === 0) {
      return;
    }

    setBulkLoading({ done: 0, total });
    try {
      const concurrency = await getAdaptiveConcurrency();
      let done = 0;

      const tasks = selectedProfiles.map((profileId) => async () => {
        try {
          await startProfile(profileId);
        } catch (error: unknown) {
          handleActionError(error, t('list.bulkStartFailed', 'Failed to start profiles'));
        } finally {
          done += 1;
          setBulkLoading({ done, total });
        }
      });

      await runConcurrent(tasks, concurrency);
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkStop = async () => {
    const total = selectedProfiles.length;
    if (total === 0) {
      return;
    }

    setBulkLoading({ done: 0, total });
    let done = 0;

    const tasks = selectedProfiles.map((profileId) => async () => {
      try {
        await stopProfile(profileId);
      } catch (error: unknown) {
        console.error('Stop failed:', error);
      } finally {
        done += 1;
        setBulkLoading({ done, total });
      }
    });

    try {
      await runConcurrent(tasks, BULK_CONCURRENCY_LIMIT);
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkExport = () => {
    const targetProfiles = getSelectedProfileItems(selectedProfiles);
    const blob = new Blob([JSON.stringify(targetProfiles, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const downloadLink = document.createElement('a');
    downloadLink.href = url;
    downloadLink.download = `profiles_export_${new Date().toISOString().slice(0, 10)}.json`;
    downloadLink.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkClearData = async () => {
    const total = selectedProfiles.length;
    if (total === 0) {
      return;
    }

    setBulkLoading({ done: 0, total });
    let done = 0;
    let failed = 0;

    const tasks = selectedProfiles.map((profileId) => async () => {
      try {
        await clearProfileData(profileId);
      } catch (error: unknown) {
        console.error('Clear profile data failed:', profileId, error);
        failed += 1;
      } finally {
        done += 1;
        setBulkLoading({ done, total });
      }
    });

    try {
      await runConcurrent(tasks, BULK_CONCURRENCY_LIMIT);
      if (failed > 0) {
        toast.warning(
          t('list.bulkClearDataPartial', 'Cleared data for {{success}} profiles, {{failed}} failed (may be running).', {
            failed,
            success: total - failed,
          }),
        );
      } else {
        toast.success(t('list.bulkClearDataSuccess', 'Cleared browsing data for all selected profiles successfully!'));
      }
      window.dispatchEvent(new CustomEvent('botzvn:storage-updated'));
    } catch (error: unknown) {
      handleApiError(error, t('list.clearDataFailed', 'Failed to clear browsing data: '));
    } finally {
      setBulkLoading(false);
      setClearDataConfirmOpen(false);
    }
  };

  const handleConfirmDelete = async () => {
    await deleteProfiles(selectedProfiles);
    setDeleteConfirmOpen(false);
    loadTrashProfiles();
    window.dispatchEvent(new CustomEvent('botzvn:storage-updated'));
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) {
        throw new Error(t('list.jsonArrayError', 'JSON must be an array'));
      }

      const total = parsed.length;
      if (total === 0) {
        return;
      }

      setBulkLoading({ done: 0, total });
      const defaultName = t('list.importedProfileDefault', 'Imported Profile');
      let done = 0;
      let firstError: unknown = null;

      const tasks = parsed.map((rawItem) => async () => {
        try {
          const { cookies, payload } = toImportedProfileEntry(rawItem, defaultName);
          const createdProfile = await createProfileApi(payload);
          if (cookies) {
            await setProfileCookies(createdProfile.id, cookies);
          }
        } catch (error: unknown) {
          if (!firstError) {
            firstError = error;
          }
        } finally {
          done += 1;
          setBulkLoading({ done, total });
        }
      });

      await runConcurrent(tasks, BULK_CONCURRENCY_LIMIT);
      await loadProfiles();

      if (firstError) {
        handleActionError(firstError, t('list.importFailed', 'Import failed'));
      }
    } catch (error: unknown) {
      handleActionError(error, t('list.importFailed', 'Import failed'));
    } finally {
      setBulkLoading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return {
    bulkLoading,
    bulkVncResults,
    clearDataConfirmOpen,
    deleteConfirmOpen,
    fileInputRef,
    limitType,
    resultsDialogOpen,
    showLimitDialog,
    handleBulkClearData,
    handleBulkCloseVnc,
    handleBulkExport,
    handleBulkOpenVnc,
    handleBulkStart,
    handleBulkStartAndOpenVnc,
    handleBulkStop,
    handleConfirmDelete,
    handleFileChange,
    setClearDataConfirmOpen,
    setDeleteConfirmOpen,
    setResultsDialogOpen,
    setShowLimitDialog,
  };
}

