import { useEffect, useMemo, useRef, useState } from 'react';

import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { Loader2, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/store/useUIStore';
import { Separator } from '@/components/ui/separator';
import { SearchSelect } from '@/components/ui/search-select';
import { ResponsiveActionButton } from '@/components/ui/responsive-action';
import { PageCard, PageContent, PageLayout, PageToolbar } from '@/components/layout/PageLayout';

import { useAppStore } from '../store';
import { useGroupStore } from '../../groups/store';
import { ProfileList } from '../components/ProfileList';
import { TrashDialog } from '../components/TrashDialog';
import { ProfileFilterPanel } from '../components/ProfileFilterPanel';
import { ProfileLimitDialog } from '../components/ProfileLimitDialog';
import { useProfileBulkActions } from '../hooks/useProfileBulkActions';
import { BulkOpenVncResultsDialog } from '../components/BulkOpenVncResultsDialog';
import { ProfileBulkActionBar, ProfileConfirmDialogs } from '../components/ProfileBulkActionBar';

import type { ChangeEvent } from 'react';
import type { SelectOption } from '@/components/ui/search-select';

const ALL_GROUP_COLOR = '#348dfe';
const DEFAULT_GROUP_COLOR = '#64748b';
const SEARCH_DEBOUNCE_MS = 250;


export function ProfilesPage() {
  const navigate = useNavigate();
  const { t } = useTranslation('profiles');
  const setPageTitle = useUIStore((state) => state.setPageTitle);

  const { groups, loadGroups } = useGroupStore(
    useShallow((state) => ({
      groups: state.groups,
      loadGroups: state.loadGroups,
    })),
  );

  const storeState = useAppStore(
    useShallow((state) => ({
      clearProfileSelection: state.clearProfileSelection,
      deleteProfiles: state.deleteProfiles,
      isLoading: state.isLoading,
      loadProfiles: state.loadProfiles,
      loadTrashProfiles: state.loadTrashProfiles,
      searchQuery: state.searchQuery,
      selectedGroupIds: state.selectedGroupIds,
      selectedProfiles: state.selectedProfiles,
      startProfile: state.startProfile,
      stopProfile: state.stopProfile,
      trashProfiles: state.trashProfiles,
      setSearchQuery: state.setSearchQuery,
      setSelectedGroupIds: state.setSelectedGroupIds,
    })),
  );

  const { clearProfileSelection, deleteProfiles, isLoading, loadProfiles, loadTrashProfiles } = storeState;
  const { searchQuery, selectedGroupIds, selectedProfiles, startProfile, stopProfile, trashProfiles } = storeState;
  const { setSearchQuery, setSelectedGroupIds } = storeState;

  const [trashOpen, setTrashOpen] = useState(false);
  const searchDebounceRef = useRef<number | null>(null);

  const bulkActions = useProfileBulkActions({
    deleteProfiles,
    loadProfiles,
    loadTrashProfiles,
    selectedProfiles,
    startProfile,
    stopProfile,
  });

  const allGroupLabel = t('list.all', 'All');
  const trashCount = trashProfiles.length;
  const selectedCount = selectedProfiles.length;
  const isBulkProcessing = Boolean(bulkActions.bulkLoading);
  const bulkProgress = bulkActions.bulkLoading || undefined;
  const trashBadgeLabel = trashCount > 99 ? '99+' : String(trashCount);
  const uncategorizedLabel = t('editor.general.uncategorized', 'Uncategorized');

  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);

  const groupOptions = useMemo<SelectOption[]>(
    () => [
      { color: ALL_GROUP_COLOR, label: allGroupLabel, value: 'all' },
      { color: DEFAULT_GROUP_COLOR, label: uncategorizedLabel, value: 'uncategorized' },
      ...groups.map((group) => ({
        color: group.color || DEFAULT_GROUP_COLOR,
        label: group.name,
        value: group.id,
      })),
    ],
    [allGroupLabel, groups, uncategorizedLabel],
  );

  const selectedGroupOptions = useMemo<SelectOption[]>(() => {
    if (selectedGroupIds.length === 0 || selectedGroupIds.includes('all')) {
      return [{ color: ALL_GROUP_COLOR, label: allGroupLabel, value: 'all' }];
    }

    return selectedGroupIds.map((groupId) => {
      if (groupId === 'uncategorized') {
        return { color: DEFAULT_GROUP_COLOR, label: uncategorizedLabel, value: 'uncategorized' };
      }

      const matchedGroup = groupById.get(groupId);

      return {
        color: matchedGroup?.color || DEFAULT_GROUP_COLOR,
        label: matchedGroup?.name || groupId,
        value: groupId,
      };
    });
  }, [allGroupLabel, groupById, selectedGroupIds, uncategorizedLabel]);

  const handleCreate = () => {
    navigate('/profile/create');
  };

  const handleGroupChange = (options: readonly SelectOption[] | null) => {
    const optionIds = (options ?? []).map((option) => option.value);
    let nextIds = optionIds;

    if (optionIds.includes('all')) {
      const previouslyHadAll = selectedGroupIds.length === 0 || selectedGroupIds.includes('all');
      nextIds = previouslyHadAll ? optionIds.filter((id) => id !== 'all') : ['all'];
    }

    if (nextIds.length === 0) {
      nextIds = ['all'];
    }

    setSelectedGroupIds(nextIds);
    loadProfiles();
  };

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(event.target.value);
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
    }

    searchDebounceRef.current = window.setTimeout(() => {
      loadProfiles();
    }, SEARCH_DEBOUNCE_MS);
  };

  useEffect(() => {
    setPageTitle(t('sidebar.items.Profiles', 'Profiles'));

    return () => setPageTitle('');
  }, [setPageTitle, t]);

  useEffect(() => {
    loadGroups();
    loadProfiles();
    loadTrashProfiles();
  }, [loadGroups, loadProfiles, loadTrashProfiles]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  return (
    <PageLayout>
      <PageToolbar className="gap-3">
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <SearchSelect<SelectOption, true>
            className="flex-1 sm:max-w-[280px] sm:min-w-[140px]"
            formatOptionLabel={formatGroupOptionLabel}
            isClearable={false}
            isMulti
            onChange={handleGroupChange}
            options={groupOptions}
            value={selectedGroupOptions}
          />

          <ResponsiveActionButton
            className="h-8 shrink-0 rounded-lg border-0 font-medium text-white sm:hidden"
            collapseAt="sm"
            icon={<Plus className="h-4 w-4" />}
            label={t('list.newProfile', 'New profile')}
            onClick={handleCreate}
          />
        </div>

        <div className="flex w-full flex-1 items-center gap-2 overflow-x-auto sm:w-auto sm:flex-none sm:flex-nowrap sm:justify-end sm:overflow-visible">
          <div className="relative flex-1 sm:w-[260px] sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              className="h-8 w-full rounded-lg border-0 bg-slate-100/80 pl-9 text-xs text-slate-700 shadow-none placeholder:text-slate-400 focus-visible:bg-slate-200/60 focus-visible:ring-0 dark:bg-slate-800/70 dark:text-slate-200 dark:focus-visible:bg-slate-800"
              onChange={handleSearchChange}
              placeholder={t('list.searchPlaceholder', 'Search profiles...')}
              type="text"
              value={searchQuery}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <ProfileFilterPanel />

            <Button
              className="h-8 w-8 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent text-slate-500 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              disabled={isLoading}
              onClick={() => loadProfiles()}
              size="icon"
              variant="ghost"
            >
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </Button>

            <Button
              className="relative h-8 w-8 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent text-slate-500 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              onClick={() => setTrashOpen(true)}
              size="icon"
              title={t('trash.title', 'Trash')}
              variant="ghost"
            >
              <Trash2 className="h-4 w-4" />
              {trashCount > 0 ? (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-slate-900">
                  {trashBadgeLabel}
                </span>
              ) : null}
            </Button>

            <Separator className="mx-1 h-4 w-px" orientation="vertical" />

            <ResponsiveActionButton
              className="h-8 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-xs font-medium text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              collapseAt="sm"
              disabled={isBulkProcessing}
              icon={<Upload className="text-primary h-4 w-4" />}
              label={t('list.bulkImport', 'Bulk import')}
              onClick={() => bulkActions.fileInputRef.current?.click()}
              variant="ghost"
            />
            <input
              accept=".json"
              className="hidden"
              onChange={bulkActions.handleFileChange}
              ref={bulkActions.fileInputRef}
              type="file"
            />

            <ResponsiveActionButton
              className="h-8 shrink-0 cursor-pointer rounded-lg border-0 px-3.5 text-xs font-medium text-white"
              collapseAt="sm"
              icon={<Plus className="h-4 w-4" />}
              label={t('list.newProfile', 'New profile')}
              onClick={handleCreate}
            />
          </div>
        </div>
      </PageToolbar>

      <PageContent>
        <PageCard className="h-full">
          {selectedCount > 0 ? (
            <ProfileBulkActionBar
              bulkProgress={bulkProgress}
              isBulkProcessing={isBulkProcessing}
              onClearData={() => bulkActions.setClearDataConfirmOpen(true)}
              onClearSelection={clearProfileSelection}
              onCloseVnc={bulkActions.handleBulkCloseVnc}
              onDelete={() => bulkActions.setDeleteConfirmOpen(true)}
              onExport={bulkActions.handleBulkExport}
              onOpenVnc={bulkActions.handleBulkOpenVnc}
              onStart={bulkActions.handleBulkStart}
              onStartAndOpenVnc={bulkActions.handleBulkStartAndOpenVnc}
              onStop={bulkActions.handleBulkStop}
              selectedCount={selectedCount}
            />
          ) : null}

          <ProfileList />

          <BulkOpenVncResultsDialog
            onOpenChange={bulkActions.setResultsDialogOpen}
            open={bulkActions.resultsDialogOpen}
            results={bulkActions.bulkVncResults}
          />

          <ProfileLimitDialog
            limitType={bulkActions.limitType}
            onClose={() => bulkActions.setShowLimitDialog(false)}
            open={bulkActions.showLimitDialog}
          />

          <ProfileConfirmDialogs
            clearDataConfirmOpen={bulkActions.clearDataConfirmOpen}
            deleteConfirmOpen={bulkActions.deleteConfirmOpen}
            isBulkProcessing={isBulkProcessing}
            onCloseClearDataConfirm={() => bulkActions.setClearDataConfirmOpen(false)}
            onCloseDeleteConfirm={() => bulkActions.setDeleteConfirmOpen(false)}
            onConfirmClearData={bulkActions.handleBulkClearData}
            onConfirmDelete={bulkActions.handleConfirmDelete}
            selectedCount={selectedCount}
          />

          <TrashDialog onOpenChange={setTrashOpen} open={trashOpen} />
        </PageCard>
      </PageContent>
    </PageLayout>
  );
}


function formatGroupOptionLabel(option: SelectOption) {
  const dotColor = option.color || DEFAULT_GROUP_COLOR;

  return (
    <div className="flex items-center gap-2">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
      <span>{option.label}</span>
    </div>
  );
}
