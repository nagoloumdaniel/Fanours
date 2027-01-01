import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { surfaceClass, cx } from './primitives.js';
import { Skeleton } from './Status.js';

export interface TableColumn<Row> {
  readonly key: string;
  readonly header: string;
  readonly render: (row: Row) => ReactNode;
  /** `end` pour les montants et les quantités. */
  readonly align?: 'start' | 'end';
  readonly sortable?: boolean;
}

export interface SortState {
  readonly key: string;
  readonly direction: 'asc' | 'desc';
}

export interface TableProps<Row> {
  readonly caption: string;
  readonly columns: ReadonlyArray<TableColumn<Row>>;
  readonly rows: ReadonlyArray<Row>;
  readonly getRowKey: (row: Row) => string;
  readonly loading?: boolean;
  readonly skeletonRows?: number;
  readonly empty?: ReactNode;
  readonly sort?: SortState;
  readonly onSort?: (key: string) => void;
}

/** Sous 768 px, chaque ligne devient une carte : le libellé de colonne précède la valeur. */
export function Table<Row>({
  caption,
  columns,
  rows,
  getRowKey,
  loading = false,
  skeletonRows = 3,
  empty,
  sort,
  onSort,
}: TableProps<Row>) {
  const align = (value: 'start' | 'end' | undefined) =>
    value === 'end' ? 'text-right tabular-nums' : 'text-left';
  const cellClass = cx(
    'px-4 py-3 max-md:flex max-md:justify-between max-md:gap-4 max-md:py-1.5 max-md:text-right',
    'max-md:before:text-left max-md:before:text-muted max-md:before:content-[attr(data-label)]',
  );
  const rowClass = 'border-t border-line max-md:block max-md:py-2';

  return (
    <div className={cx(surfaceClass, 'w-full overflow-x-auto')}>
      <table className="w-full border-collapse text-sm max-md:block" aria-busy={loading}>
        <caption className="px-4 py-3 text-left font-semibold max-md:block">{caption}</caption>
        <thead className="max-md:block">
          <tr className="border-t border-line max-md:flex max-md:flex-wrap">
            {columns.map((column) => {
              const sorted = sort?.key === column.key ? sort.direction : null;
              const Icon =
                sorted === 'asc' ? ChevronUp : sorted === 'desc' ? ChevronDown : ChevronsUpDown;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={cx(
                    'px-4 py-2 font-semibold text-muted',
                    align(column.align),
                    !(column.sortable && onSort) && 'max-md:sr-only',
                  )}
                >
                  {column.sortable && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(column.key)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-control font-semibold pointer-coarse:min-h-11"
                    >
                      {column.header}
                      <Icon aria-hidden="true" className="size-3.5" />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {loading
            ? Array.from({ length: skeletonRows }, (_, row) => (
                <tr key={row} className={rowClass}>
                  {columns.map((column) => (
                    <td key={column.key} className="px-4 py-3 max-md:block max-md:py-1.5">
                      <Skeleton />
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr key={getRowKey(row)} className={rowClass}>
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      data-label={column.header}
                      className={cx(cellClass, align(column.align))}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
          {!loading && rows.length === 0 && empty && (
            <tr className={rowClass}>
              <td colSpan={columns.length} className="p-4 max-md:block">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
