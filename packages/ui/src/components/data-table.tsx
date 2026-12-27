import * as React from "react";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { flexRender, getCoreRowModel, getPaginationRowModel, useReactTable } from "@tanstack/react-table";

import { Button } from "./button";
import { cn } from "../lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

import type { ColumnDef, PaginationState, RowSelectionState, Table as TanstackTable } from "@tanstack/react-table";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DataTableLabels {
  empty?: string;
  firstPage?: string;
  lastPage?: string;
  loading?: string;
  nextPage?: string;
  prevPage?: string;
  perPage?: (size: number) => string;
  totalRows?: (count: number) => string;
}

export interface DataTableProps<TData> {
  /** Column definitions from TanStack Table */
  columns: ColumnDef<TData, any>[];
  /** Row data */
  data: TData[];
  /** Default page size. Defaults to 50 */
  defaultPageSize?: number;
  /** Empty state content */
  emptyContent?: React.ReactNode;
  /** Profile-like rows can opt into an inline detail row without changing pagination or selection. */
  expandedRowIds?: ReadonlySet<string>;
  /** Header row className override */
  headerClassName?: string;
  /** Loading state — shows spinner row */
  isLoading?: boolean;
  /** Optional localized UI strings */
  labels?: DataTableLabels;
  onRowSelectionChange?: React.Dispatch<React.SetStateAction<RowSelectionState>>;
  /** Available page sizes. Defaults to [20, 50, 100] */
  pageSizeOptions?: number[];
  /** Body row className */
  rowClassName?: string | ((row: TData, isSelected: boolean) => string);
  /** Controlled row selection state */
  rowSelection?: RowSelectionState;
  /** Left slot inside the footer (e.g. bulk-action buttons) */
  footerLeft?: (table: TanstackTable<TData>) => React.ReactNode;
  /** Unique row id extractor */
  getRowId?: (row: TData) => string;
  /** Called with the current page's row data whenever pagination changes */
  onPageChange?: (visibleRows: TData[]) => void;
  /** Content rendered directly below an expanded data row. */
  renderExpandedRow?: (row: TData) => React.ReactNode;
  /** Content rendered directly below an expanded data row as custom TableRows (unwrapped). */
  renderExpandedRows?: (row: TData) => React.ReactNode;
}

// ─── Page size selector label ─────────────────────────────────────────────────

const PAGE_SIZES_DEFAULT = [20, 50, 100];


// ─── Component ────────────────────────────────────────────────────────────────

export function DataTable<TData>({
  columns,
  data,
  emptyContent,
  expandedRowIds,
  footerLeft,
  getRowId,
  headerClassName,
  labels,
  renderExpandedRow,
  renderExpandedRows,
  rowClassName,
  rowSelection,
  defaultPageSize = 50,
  isLoading = false,
  pageSizeOptions = PAGE_SIZES_DEFAULT,
  onPageChange,
  onRowSelectionChange,
}: DataTableProps<TData>) {
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: defaultPageSize,
  });

  const tableConfig: any = {
    columns,
    data,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    state: {
      pagination,
    },
    onPaginationChange: (updater: any) => {
      setPagination((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        return next;
      });
    },
    onRowSelectionChange,
  };

  if (rowSelection !== undefined) {
    tableConfig.state.rowSelection = rowSelection;
  }
  if (getRowId) {
    tableConfig.getRowId = getRowId;
  }

  const table = useReactTable<TData>(tableConfig);

  // Fire onPageChange when the SET of visible row IDs changes (pagination, filter, load).
  // We deliberately do NOT track `data` by reference — status updates from hydratePage
  // mutate profile objects within `data`, which would re-trigger this effect and create
  // an infinite loop: hydratePage → status change → data change → onPageChange → hydratePage.
  const visibleRowIds = table
    .getRowModel()
    .rows.map((r) => r.id)
    .join(",");

  React.useEffect(() => {
    if (onPageChange && visibleRowIds) {
      const rows = table.getRowModel().rows.map((r) => r.original);
      onPageChange(rows);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleRowIds]);

  const { pageIndex, pageSize } = table.getState().pagination;
  const totalRows = table.getFilteredRowModel().rows.length;
  const from = totalRows === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min((pageIndex + 1) * pageSize, totalRows);
  const pageCount = table.getPageCount() || 1;

  return (
    <>
      {/* ── Scrollable table area ── */}
      <Table containerClassName="custom-scrollbar min-h-0 flex-1 overflow-auto">
        <TableHeader
          className={cn(
            "sticky top-0 z-20 border-0 bg-slate-100/80 shadow-[0_1px_0_0_rgba(15,23,42,0.05)] backdrop-blur-xs [&_tr]:shadow-none dark:bg-slate-800/70 dark:shadow-[0_1px_0_0_rgba(255,255,255,0.06)]",
            headerClassName,
          )}
        >
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow className="border-0 shadow-none hover:bg-transparent" key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead
                  className={cn(
                    "h-9 align-middle text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400",
                    (header.column.columnDef.meta as any)?.className,
                  )}
                  key={header.id}
                  style={header.column.columnDef.size !== undefined ? { width: header.column.columnDef.size } : undefined}
                >
                  {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>

        <TableBody>
          {isLoading ? (
            <TableRow>
              <TableCell className="h-32 text-center text-slate-400" colSpan={columns.length}>
                <div className="flex items-center justify-center gap-2">
                  <svg className="text-primary h-5 w-5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" d="M4 12a8 8 0 018-8v8H4z" fill="currentColor" />
                  </svg>
                  <span className="text-sm">{labels?.loading ?? "Loading..."}</span>
                </div>
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length ? (
            table.getRowModel().rows.map((row) => {
              const isSelected = row.getIsSelected();
              const customClass = typeof rowClassName === "function" ? rowClassName(row.original, isSelected) : rowClassName;
              const expandedContent = expandedRowIds?.has(row.id) ? renderExpandedRow?.(row.original) : null;

              return (
                <React.Fragment key={row.id}>
                  <TableRow
                    className={cn(
                      "group relative z-0 cursor-default border-0 bg-transparent shadow-[0_1px_0_0_rgba(15,23,42,0.035)] transition-colors hover:bg-slate-50/80 dark:shadow-[0_1px_0_0_rgba(255,255,255,0.03)] dark:hover:bg-slate-800/50",
                      customClass,
                    )}
                    data-state={isSelected ? "selected" : undefined}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        className={cn("border-0 py-2.5 align-middle transition-colors", (cell.column.columnDef.meta as any)?.className)}
                        key={cell.id}
                        style={cell.column.columnDef.size !== undefined ? { width: cell.column.columnDef.size } : undefined}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                  {expandedContent && (
                    <TableRow className="border-0 bg-slate-50/80 hover:bg-slate-50/80 dark:bg-slate-950/30 dark:hover:bg-slate-950/30">
                      <TableCell className="border-0 p-0" colSpan={columns.length}>
                        {expandedContent}
                      </TableCell>
                    </TableRow>
                  )}
                  {renderExpandedRows && expandedRowIds?.has(row.id) && renderExpandedRows(row.original)}
                </React.Fragment>
              );
            })
          ) : (
            <TableRow>
              <TableCell className="h-24 text-center text-slate-500" colSpan={columns.length}>
                {emptyContent ?? labels?.empty ?? "No data available."}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      {/* ── Pinned pagination footer ── */}
      <div className="shrink-0 border-t border-slate-100 bg-white/60 px-4 py-2 backdrop-blur-sm dark:border-slate-700/50 dark:bg-slate-800/60">
        <div className="flex items-center justify-between gap-4">
          {/* Left slot */}
          <div className="flex min-w-[180px] items-center gap-2">
            {footerLeft ? (
              footerLeft(table)
            ) : (
              <span className="text-xs text-slate-400 tabular-nums">
                {labels?.totalRows ? labels.totalRows(totalRows) : `${totalRows} rows`}
              </span>
            )}
          </div>

          {/* Centre: range */}
          <span className="hidden text-xs text-slate-500 tabular-nums sm:block">{totalRows > 0 ? `${from}–${to} / ${totalRows}` : "–"}</span>

          {/* Right: page size + navigation */}
          <div className="flex items-center gap-2">
            <Select
              onValueChange={(val) => {
                table.setPageSize(Number(val));
                table.setPageIndex(0);
              }}
              value={String(pageSize)}
            >
              <SelectTrigger className="h-8 w-fit rounded-lg border-0 bg-slate-100 px-3 text-xs shadow-none dark:bg-slate-700">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((size) => (
                  <SelectItem className="text-xs" key={size} value={String(size)}>
                    {labels?.perPage ? labels.perPage(size) : `${size} / page`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="flex items-center gap-0.5">
              <Button
                className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.setPageIndex(0)}
                size="icon"
                title={labels?.firstPage ?? "First page"}
                variant="ghost"
              >
                <ChevronsLeft className="h-4 w-4" />
              </Button>
              <Button
                className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.previousPage()}
                size="icon"
                title={labels?.prevPage ?? "Previous page"}
                variant="ghost"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              <span className="inline-flex h-8 min-w-[60px] items-center justify-center rounded-lg bg-slate-100 px-3 text-center text-xs font-semibold text-slate-700 tabular-nums dark:bg-slate-700 dark:text-slate-300">
                {pageIndex + 1} / {pageCount}
              </span>

              <Button
                className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                disabled={!table.getCanNextPage()}
                onClick={() => table.nextPage()}
                size="icon"
                title={labels?.nextPage ?? "Next page"}
                variant="ghost"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                disabled={!table.getCanNextPage()}
                onClick={() => table.setPageIndex(pageCount - 1)}
                size="icon"
                title={labels?.lastPage ?? "Last page"}
                variant="ghost"
              >
                <ChevronsRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
