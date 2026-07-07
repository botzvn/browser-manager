import * as React from "react";

import type { ColumnDef, PaginationState, RowSelectionState, Table as TanstackTable } from "@tanstack/react-table";
import { flexRender, getCoreRowModel, getPaginationRowModel, useReactTable } from "@tanstack/react-table";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

interface DataTableProps<TData> {
  /** Row data */
  data: TData[];
  /** Column definitions from TanStack Table */
  columns: ColumnDef<TData, any>[];
  /** Unique row id extractor */
  getRowId?: (row: TData) => string;
  /** Controlled row selection state */
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: React.Dispatch<React.SetStateAction<RowSelectionState>>;
  /** Available page sizes. Defaults to [20, 50, 100] */
  pageSizeOptions?: number[];
  /** Default page size. Defaults to 50 */
  defaultPageSize?: number;
  /** Empty state content */
  emptyContent?: React.ReactNode;
  /** Left slot inside the footer (e.g. bulk-action buttons) */
  footerLeft?: (table: TanstackTable<TData>) => React.ReactNode;
  /** Called with the current page's row data whenever pagination changes */
  onPageChange?: (visibleRows: TData[]) => void;
  /** Header row className override */
  headerClassName?: string;
  /** Body row className */
  rowClassName?: string | ((row: TData, isSelected: boolean) => string);
  /** Loading state — shows spinner row */
  isLoading?: boolean;
}

// ─── Page size selector label ─────────────────────────────────────────────────

const PAGE_SIZES_DEFAULT = [20, 50, 100];

// ─── Component ────────────────────────────────────────────────────────────────

export function DataTable<TData>({
  data,
  columns,
  getRowId,
  rowSelection,
  onRowSelectionChange,
  pageSizeOptions = PAGE_SIZES_DEFAULT,
  defaultPageSize = 50,
  emptyContent,
  footerLeft,
  onPageChange,
  headerClassName,
  rowClassName,
  isLoading = false,
}: DataTableProps<TData>) {
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: defaultPageSize,
  });

  const tableConfig: any = {
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onRowSelectionChange,
    onPaginationChange: (updater: any) => {
      setPagination((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        return next;
      });
    },
    state: {
      pagination,
    },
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
      <div className="h-0 flex-1 overflow-auto">
        <Table>
          <TableHeader className={cn("sticky top-0 z-20 border-0 bg-slate-50 shadow-sm dark:bg-slate-900", headerClassName)}>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-0 hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id} className="h-10 align-middle text-xs font-semibold tracking-wider text-slate-600 uppercase dark:text-slate-400">
                    {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>

          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-32 text-center text-slate-400">
                  <div className="flex items-center justify-center gap-2">
                    <svg className="text-primary h-5 w-5 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span className="text-sm">Đang tải...</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : table.getRowModel().rows.length ? (
              table.getRowModel().rows.map((row) => {
                const isSelected = row.getIsSelected();
                const customClass = typeof rowClassName === "function" ? rowClassName(row.original, isSelected) : rowClassName;
                return (
                  <TableRow
                    key={row.id}
                    data-state={isSelected ? "selected" : undefined}
                    className={cn(
                      "group dark:hover:bg-primary/10 relative z-0 cursor-default border-0 bg-white/30 shadow-[0_1px_0_0_rgba(0,0,0,0.03)] transition-all hover:z-10 hover:bg-white/90 hover:shadow-md dark:bg-slate-900/40 dark:shadow-[0_1px_0_0_rgba(255,255,255,0.015)] dark:hover:bg-slate-800/80",
                      customClass,
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="border-0 py-2.5 align-middle transition-colors">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center text-slate-500">
                  {emptyContent ?? "Không có dữ liệu."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>

          {/* ── Pagination footer inside the table ── */}
          <TableFooter className="border-t border-slate-100 bg-white/60 backdrop-blur-sm dark:border-slate-700/50 dark:bg-slate-800/60">
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="px-4 py-2">
                <div className="flex items-center justify-between gap-4">
                  {/* Left slot */}
                  <div className="flex min-w-[180px] items-center gap-2">{footerLeft ? footerLeft(table) : <span className="text-xs text-slate-400 tabular-nums">{totalRows} dòng</span>}</div>

                  {/* Centre: range */}
                  <span className="hidden text-xs text-slate-500 tabular-nums sm:block">{totalRows > 0 ? `${from}–${to} / ${totalRows}` : "–"}</span>

                  {/* Right: page size + navigation */}
                  <div className="flex items-center gap-2">
                    <Select
                      value={String(pageSize)}
                      onValueChange={(val) => {
                        table.setPageSize(Number(val));
                        table.setPageIndex(0);
                      }}
                    >
                      <SelectTrigger className="h-8 w-[90px] rounded-lg border-0 bg-slate-100 text-xs shadow-none dark:bg-slate-700">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {pageSizeOptions.map((size) => (
                          <SelectItem key={size} value={String(size)} className="text-xs">
                            {size} / trang
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <div className="flex items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                        onClick={() => table.setPageIndex(0)}
                        disabled={!table.getCanPreviousPage()}
                        title="Trang đầu"
                      >
                        <ChevronsLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                        onClick={() => table.previousPage()}
                        disabled={!table.getCanPreviousPage()}
                        title="Trang trước"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>

                      <span className="min-w-[60px] rounded-lg bg-slate-100 px-3 py-1 text-center text-xs font-semibold text-slate-700 tabular-nums dark:bg-slate-700 dark:text-slate-300">
                        {pageIndex + 1} / {pageCount}
                      </span>

                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                        onClick={() => table.nextPage()}
                        disabled={!table.getCanNextPage()}
                        title="Trang sau"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-primary h-8 w-8 rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-700"
                        onClick={() => table.setPageIndex(pageCount - 1)}
                        disabled={!table.getCanNextPage()}
                        title="Trang cuối"
                      >
                        <ChevronsRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}
