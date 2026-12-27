import * as React from 'react';

import { useTranslation } from 'react-i18next';
import { DataTable as BaseDataTable } from '@botzvn/ui/components/data-table';

import type { DataTableLabels, DataTableProps } from '@botzvn/ui/components/data-table';

export type { DataTableLabels, DataTableProps };


export function DataTable<TData>({ labels, ...props }: DataTableProps<TData>) {
  const { t } = useTranslation('common');

  const localizedLabels = React.useMemo<DataTableLabels>(
    () => ({
      empty: t('table.empty', 'No data available.'),
      firstPage: t('table.firstPage', 'First page'),
      lastPage: t('table.lastPage', 'Last page'),
      loading: t('table.loading', 'Loading...'),
      nextPage: t('table.nextPage', 'Next page'),
      prevPage: t('table.prevPage', 'Previous page'),
      perPage: (size: number) => t('table.perPage', { defaultValue: '{{size}} / page', size }),
      totalRows: (count: number) => t('table.totalRows', { count, defaultValue: '{{count}} rows' }),
      ...labels,
    }),
    [labels, t],
  );

  return <BaseDataTable<TData> labels={localizedLabels} {...props} />;
}

