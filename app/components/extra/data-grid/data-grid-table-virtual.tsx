import * as stylex from '@stylexjs/stylex'
import { flexRender } from '@tanstack/react-table'
import type { Column, Row } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { VirtualItem, Virtualizer, VirtualizerOptions } from '@tanstack/react-virtual'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, Ref } from 'react'
import { Spinner } from '#/components/extra/spinner'
import { useDataGrid } from './data-grid'
import type { DataGridFeatures, DataGridTableInstance } from './data-grid'
import {
  DataGridTableAddRow,
  DataGridTableBase,
  DataGridTableBody,
  DataGridTableEmpty,
  DataGridTableFillBodyCell,
  DataGridTableFillHeadCell,
  DataGridTableFoot,
  DataGridTableHead,
  DataGridTableHeadRow,
  DataGridTableHeadRowCell,
  DataGridTableHeadRowCellResize,
  DataGridTableRenderedRow,
  DataGridTableRowSpacer,
  DataGridTableViewport,
  getDataGridScrollAreaViewport,
  getDataGridTableMergedHeaderGroups,
  getDataGridTableRowSections,
  getPinningStyles,
  hasDataGridTableRightPinnedColumns
} from './data-grid-table'
import type { DataGridTablePinnedBoundary } from './data-grid-table'
import { dataGridTableVirtualStyles as s3 } from './data-grid-table.stylex'

interface DataGridTableVirtualScrollElements {
  containerElement: HTMLDivElement | null
  scrollElement: HTMLElement | null
}

type DataGridTableVirtualizerInstance = Virtualizer<HTMLElement, HTMLTableRowElement>

type DataGridTableVirtualScrollAlignment = 'auto' | 'center' | 'start' | 'end'

interface DataGridTableColumnVirtualizerOptions {
  /** Off unless explicitly true; a column window is opt-in. */
  enabled?: boolean
  overscan?: number
}

interface DataGridTableColumnScrollRequest {
  align: DataGridTableVirtualScrollAlignment
  behavior: ScrollBehavior
  columnId: string | undefined
  columnIndex: number
  scrollElement: HTMLElement
}

function isSameDataGridTableColumnScrollRequest(
  previous: DataGridTableColumnScrollRequest | null,
  next: DataGridTableColumnScrollRequest
) {
  return (
    previous?.align === next.align &&
    previous.behavior === next.behavior &&
    previous.columnId === next.columnId &&
    previous.columnIndex === next.columnIndex &&
    previous.scrollElement === next.scrollElement
  )
}

interface DataGridTableVirtualScrollRequest {
  align: DataGridTableVirtualScrollAlignment
  behavior: ScrollBehavior
  containerElement: HTMLDivElement
  headerSticky: boolean
  isVirtualizationEnabled: boolean
  rowId: string | undefined
  rowIndex: number
  scrollElement: HTMLElement
}

function isSameDataGridTableScrollRequest(
  previous: DataGridTableVirtualScrollRequest | null,
  next: DataGridTableVirtualScrollRequest
) {
  return (
    previous?.align === next.align &&
    previous.behavior === next.behavior &&
    previous.containerElement === next.containerElement &&
    previous.headerSticky === next.headerSticky &&
    previous.isVirtualizationEnabled === next.isVirtualizationEnabled &&
    previous.rowId === next.rowId &&
    previous.rowIndex === next.rowIndex &&
    previous.scrollElement === next.scrollElement
  )
}

function getDataGridTableScrollTarget({
  align,
  clientHeight,
  rowBottom,
  rowHeight,
  rowTop,
  scrollHeight,
  scrollTop,
  viewportTopOffset = 0
}: {
  align: DataGridTableVirtualScrollAlignment
  clientHeight: number
  rowBottom: number
  rowHeight: number
  rowTop: number
  scrollHeight: number
  scrollTop: number
  viewportTopOffset?: number
}) {
  const visibleHeight = Math.max(0, clientHeight - viewportTopOffset)
  const viewportTop = scrollTop + viewportTopOffset
  const viewportBottom = scrollTop + clientHeight

  const targetTop =
    align === 'auto'
      ? rowTop < viewportTop
        ? rowTop - viewportTopOffset
        : rowBottom > viewportBottom
          ? rowBottom - clientHeight
          : null
      : align === 'start'
        ? rowTop - viewportTopOffset
        : align === 'end'
          ? rowBottom - clientHeight
          : rowTop - viewportTopOffset - Math.max(0, (visibleHeight - rowHeight) / 2)

  if (targetTop === null) return null

  return Math.min(Math.max(0, targetTop), Math.max(0, scrollHeight - clientHeight))
}

function getDataGridTableHeaderOffset({
  containerElement,
  headerSticky,
  scrollElement
}: {
  containerElement: HTMLDivElement
  headerSticky: boolean
  scrollElement: HTMLElement
}) {
  if (!headerSticky) return 0

  const headerElement = containerElement.querySelector<HTMLElement>(
    ':scope > [data-slot="data-grid-table"] > thead'
  )

  if (!headerElement) return 0

  const scrollRect = scrollElement.getBoundingClientRect()
  const headerRect = headerElement.getBoundingClientRect()
  const headerBottomOffset = headerRect.bottom - scrollRect.top
  const overlapsViewportTop = headerRect.top <= scrollRect.top + 0.5 && headerBottomOffset > 0

  if (!overlapsViewportTop) return 0

  return Math.min(scrollElement.clientHeight, Math.max(0, headerBottomOffset))
}

function scrollDataGridTableToOffset({
  behavior,
  scrollElement,
  targetTop,
  virtualizer
}: {
  behavior: ScrollBehavior
  scrollElement: HTMLElement
  targetTop: number
  virtualizer?: DataGridTableVirtualizerInstance
}) {
  if (virtualizer) {
    virtualizer.scrollToOffset(targetTop, { align: 'start', behavior })
  } else if (typeof scrollElement.scrollTo === 'function') {
    scrollElement.scrollTo({ behavior, top: targetTop })
  } else {
    scrollElement.scrollTop = targetTop
  }
}

function scrollDataGridTableRowIntoView({
  align,
  behavior,
  cancelPendingScroll = false,
  containerElement,
  headerSticky,
  rowIndex,
  scrollElement,
  virtualizer
}: {
  align: DataGridTableVirtualScrollAlignment
  behavior: ScrollBehavior
  cancelPendingScroll?: boolean
  containerElement: HTMLDivElement | null
  headerSticky: boolean
  rowIndex: number
  scrollElement: HTMLElement | null
  virtualizer?: DataGridTableVirtualizerInstance
}) {
  if (!containerElement || !scrollElement) return false

  const rowElement = containerElement.querySelector<HTMLTableRowElement>(
    `:scope > [data-slot="data-grid-table"] > tbody > tr[data-index="${rowIndex}"]`
  )

  if (!rowElement) return false

  const scrollRect = scrollElement.getBoundingClientRect()
  const rowRect = rowElement.getBoundingClientRect()
  const viewportTopOffset = getDataGridTableHeaderOffset({
    containerElement,
    headerSticky,
    scrollElement
  })
  const rowTop = scrollElement.scrollTop + rowRect.top - scrollRect.top
  const rowBottom = scrollElement.scrollTop + rowRect.bottom - scrollRect.top
  const targetTop = getDataGridTableScrollTarget({
    align,
    clientHeight: scrollElement.clientHeight,
    rowBottom,
    rowHeight: rowRect.height || rowElement.offsetHeight,
    rowTop,
    scrollHeight: scrollElement.scrollHeight,
    scrollTop: scrollElement.scrollTop,
    viewportTopOffset
  })

  if (targetTop === null || Math.abs(targetTop - scrollElement.scrollTop) < 0.5) {
    if (cancelPendingScroll) {
      scrollDataGridTableToOffset({
        behavior: 'auto',
        scrollElement,
        targetTop: scrollElement.scrollTop,
        virtualizer
      })
    }

    return true
  }

  scrollDataGridTableToOffset({
    behavior,
    scrollElement,
    targetTop,
    virtualizer
  })

  return true
}

type DataGridTableVirtualizerOptions<TData extends object> = Omit<
  VirtualizerOptions<HTMLElement, HTMLTableRowElement>,
  'count' | 'estimateSize' | 'getItemKey' | 'getScrollElement'
> & {
  estimateSize?: (index: number, row: Row<DataGridFeatures, TData>) => number
  getItemKey?: (index: number, row: Row<DataGridFeatures, TData>) => string | number
  getScrollElement?: (elements: DataGridTableVirtualScrollElements) => HTMLElement | null
}

interface DataGridTableVirtualProps<TData extends object> {
  table: DataGridTableInstance<TData>
  height?: number | string
  estimateSize?: number
  overscan?: number
  /** Scroll animation used when revealing a controlled target row. */
  scrollBehavior?: ScrollBehavior
  /** Alignment used when revealing a controlled target row. Defaults to auto. */
  scrollToRowAlign?: DataGridTableVirtualScrollAlignment
  /** Index within the center (non-pinned) row section to reveal. */
  scrollToRowIndex?: number
  /**
   * Opt-in horizontal virtualization of the CENTER columns. Activates only
   * under a fixed table layout with a single ungrouped header row; pinned
   * columns stay mounted, and anything else falls back to full-column
   * rendering. `scrollBehavior` is shared with controlled row scrolling.
   */
  columnVirtualizerOptions?: DataGridTableColumnVirtualizerOptions
  /** Alignment used when revealing a controlled target column. */
  scrollToColumnAlign?: DataGridTableVirtualScrollAlignment
  /** Index within the center (non-pinned) visible leaf columns to reveal. */
  scrollToColumnIndex?: number
  footerContent?: ReactNode
  renderHeader?: boolean
  onFetchMore?: () => void
  isFetchingMore?: boolean
  hasMore?: boolean
  fetchMoreOffset?: number
  virtualizerOptions?: DataGridTableVirtualizerOptions<TData>
}

interface VirtualBodyProps<TData extends object> {
  table: DataGridTableInstance<TData>
  topRows: Row<DataGridFeatures, TData>[]
  centerRows: Row<DataGridFeatures, TData>[]
  bottomRows: Row<DataGridFeatures, TData>[]
  virtualItems: VirtualItem[]
  totalSize: number
  isVirtualizationEnabled: boolean
  isInfiniteMode: boolean
  isFetchingMore: boolean
  hasMore?: boolean
  loadingMoreMessage: ReactNode
  allRowsLoadedMessage: ReactNode
  measureRowRef?: (element: HTMLTableRowElement | null) => void
  centerColumnWindow?: { start: number; end: number }
}

function DataGridTableVirtualPinnedPlaceholderCell<TData extends object>({
  column
}: {
  column: Column<DataGridFeatures, TData>
}) {
  const { props } = useDataGrid()
  const isPinned = column.getIsPinned()
  const isLastStartPinned = isPinned === 'start' && column.getIsLastColumn('start')
  const isFirstEndPinned = isPinned === 'end' && column.getIsFirstColumn('end')

  return (
    <td
      aria-hidden='true'
      style={{
        ...(props.tableLayout?.columnsPinnable && column.getCanPin() && getPinningStyles(column)),
        ...(props.tableLayout?.columnsResizable && {
          width: `calc(var(--col-${column.id}-size) * 1px)`
        })
      }}
      data-pinned={isPinned || undefined}
      data-last-col={isLastStartPinned ? 'start' : isFirstEndPinned ? 'end' : undefined}
      {...stylex.props(
        s3.placeholderCell,
        props.tableLayout?.cellBorder && s3.cellBorder,
        props.tableLayout?.columnsPinnable && column.getCanPin() && isPinned && s3.pinnedCell,
        props.tableLayout?.columnsPinnable &&
          column.getCanPin() &&
          isPinned === 'start' &&
          isLastStartPinned &&
          s3.pinnedDividerStart,
        props.tableLayout?.columnsPinnable &&
          column.getCanPin() &&
          isPinned === 'end' &&
          isFirstEndPinned &&
          s3.pinnedDividerEnd
      )}
    />
  )
}

function DataGridTableVirtualUtilityRow<TData extends object>({
  table,
  children,
  centerCellStyles,
  centerCellStyle,
  ariaHidden
}: {
  table: DataGridTableInstance<TData>
  children: ReactNode
  centerCellStyles?: stylex.StyleXStyles
  centerCellStyle?: CSSProperties
  ariaHidden?: boolean
}) {
  const { props } = useDataGrid()
  const leftVisibleColumns = table.getStartVisibleLeafColumns()
  const centerVisibleColumns = table.getCenterVisibleLeafColumns()
  const rightVisibleColumns = table.getEndVisibleLeafColumns()
  const hasRightPinnedColumns = hasDataGridTableRightPinnedColumns(table)

  return (
    <tr aria-hidden={ariaHidden || undefined}>
      {leftVisibleColumns.map((column) => (
        <DataGridTableVirtualPinnedPlaceholderCell column={column} key={column.id} />
      ))}
      <td
        colSpan={Math.max(centerVisibleColumns.length, 1)}
        style={centerCellStyle}
        {...stylex.props(s3.utilityCenterCell, centerCellStyles)}
      >
        {children}
      </td>
      {props.tableLayout?.columnsResizable && hasRightPinnedColumns ? (
        <DataGridTableFillBodyCell table={table} />
      ) : null}
      {rightVisibleColumns.map((column) => (
        <DataGridTableVirtualPinnedPlaceholderCell column={column} key={column.id} />
      ))}
      {props.tableLayout?.columnsResizable && !hasRightPinnedColumns ? (
        <DataGridTableFillBodyCell table={table} />
      ) : null}
    </tr>
  )
}

function DataGridTableVirtualSpacer<TData extends object>({
  table,
  height
}: {
  table: DataGridTableInstance<TData>
  height: number
}) {
  if (height <= 0) return null

  return (
    <DataGridTableVirtualUtilityRow
      table={table}
      ariaHidden
      centerCellStyle={{ height, padding: 0 }}
    >
      {null}
    </DataGridTableVirtualUtilityRow>
  )
}

function DataGridTableVirtualStatusRow<TData extends object>({
  table,
  children,
  compact
}: {
  table: DataGridTableInstance<TData>
  children: ReactNode
  compact?: boolean
}) {
  return (
    <DataGridTableVirtualUtilityRow
      table={table}
      centerCellStyles={compact ? s3.statusCellCompact : s3.statusCell}
    >
      {children}
    </DataGridTableVirtualUtilityRow>
  )
}

/**
 * Props of `DataGridTableRenderedRow`, mirrored as a named generic type: the
 * component declares them inline in data-grid-table, and the memo factory
 * inside the body needs a named type so `memo` infers the concrete `TData`.
 */
interface DataGridTableRenderedRowProps<TData extends object> {
  row: Row<DataGridFeatures, TData>
  pinnedBoundary?: DataGridTablePinnedBoundary
  rowRef?: Ref<HTMLTableRowElement>
  /** Virtualized list index, rendered as data-index for measureElement. */
  rowIndex?: number
  /**
   * Column-virtualization window over the CENTER cells: only the inclusive
   * [start, end] slice renders, and each flank collapses into one colSpan
   * spacer.
   */
  centerWindow?: { start: number; end: number }
}

function isDataGridTableInstance(value: unknown): value is DataGridTableInstance<object> {
  return typeof value === 'object' && value !== null && 'state' in value
}

function isDataGridTableRow(value: unknown): value is Row<DataGridFeatures, object> {
  return typeof value === 'object' && value !== null && 'id' in value
}

function isColumnResizing(table: unknown): boolean {
  return isDataGridTableInstance(table) && !!table.state.columnResizing.isResizingColumn
}

type RenderedRowMemoProps = Omit<DataGridTableRenderedRowProps<object>, 'row'> & {
  row: unknown
  table: unknown
}

function isRenderedRowMemoProps(props: RenderedRowMemoProps): props is RenderedRowMemoProps & {
  row: Row<DataGridFeatures, object>
  table: DataGridTableInstance<object>
} {
  return isDataGridTableRow(props.row) && isDataGridTableInstance(props.table)
}

const RenderedRowMemoInner = memo(
  (rowProps: RenderedRowMemoProps) => {
    if (!isRenderedRowMemoProps(rowProps)) return null
    return <DataGridTableRenderedRow {...rowProps} />
  },
  (prev, next) =>
    prev.row === next.row &&
    prev.rowIndex === next.rowIndex &&
    prev.rowRef === next.rowRef &&
    prev.pinnedBoundary === next.pinnedBoundary &&
    prev.centerWindow?.start === next.centerWindow?.start &&
    prev.centerWindow?.end === next.centerWindow?.end &&
    prev.table === next.table
)

/**
 * Memoized rendered row: identity comparison on row/window inputs. The
 * memo component is hoisted to module scope (lint: no components during
 * render). The table instance travels as an explicit prop so the memoized
 * wrapper no longer closes over it.
 */
function renderRenderedRow<TData extends object>(
  props: DataGridTableRenderedRowProps<TData> & { table: DataGridTableInstance<TData> }
) {
  return <RenderedRowMemoInner {...props} />
}

const RenderedRowMemo = Object.assign(RenderedRowMemoInner, { renderRenderedRow })

type VirtualBodyMemoProps = Omit<
  VirtualBodyProps<object>,
  'table' | 'topRows' | 'centerRows' | 'bottomRows'
> & {
  table: unknown
  topRows: unknown
  centerRows: unknown
  bottomRows: unknown
}

function isVirtualBodyMemoProps(props: VirtualBodyMemoProps): props is VirtualBodyProps<object> {
  return (
    isDataGridTableInstance(props.table) &&
    Array.isArray(props.topRows) &&
    Array.isArray(props.centerRows) &&
    Array.isArray(props.bottomRows)
  )
}

const MemoizedVirtualBodyInner = memo(
  (bodyProps: VirtualBodyMemoProps) => {
    if (!isVirtualBodyMemoProps(bodyProps)) return null
    return <DataGridTableVirtualBody {...bodyProps} />
  },
  (_prev, next) => isColumnResizing(next.table)
)

/**
 * Memoized virtual body: skips re-renders during an active column resize.
 * Column widths update via CSS variables on the <table> element, so the
 * browser handles width changes without React re-renders. A cell-selection
 * drag gets the same treatment: painting goes through each cell's own
 * Subscribe, and the virtualizer re-renders itself from inside the memo
 * boundary, so parent-driven reconciliation during the drag is waste.
 */
function renderVirtualBody<TData extends object>(props: VirtualBodyProps<TData>) {
  return <MemoizedVirtualBodyInner {...props} />
}

const MemoizedVirtualBody = Object.assign(MemoizedVirtualBodyInner, { renderVirtualBody })

function DataGridTableVirtualBody<TData extends object>({
  table,
  topRows,
  centerRows,
  bottomRows,
  virtualItems,
  totalSize,
  isVirtualizationEnabled,
  isInfiniteMode,
  isFetchingMore,
  hasMore,
  loadingMoreMessage,
  allRowsLoadedMessage,
  measureRowRef,
  centerColumnWindow
}: VirtualBodyProps<TData>) {
  const { isLoading } = useDataGrid()
  // A scroll frame only shifts the window, so every surviving row's inputs
  // are identical and its last render is reused; the per-frame cost is the
  // rows entering the window, not all mounted rows. Cell-level state
  // (selection, focus, row checks) repaints through each cell's own
  // Subscribe, and any real data change rebuilds the row wrappers, so
  // identity comparison is safe. The memoized wrapper is hoisted to module
  // scope (`RenderedRowMemo`).
  const totalRows = topRows.length + centerRows.length + bottomRows.length

  if (!totalRows) {
    // Initial load must not flash the empty state as if the query returned
    // nothing.
    if (isLoading) {
      return (
        <DataGridTableVirtualStatusRow table={table}>
          <div {...stylex.props(s3.statusInner)}>
            <Spinner style={s3.spinner} />
            {loadingMoreMessage}
          </div>
        </DataGridTableVirtualStatusRow>
      )
    }

    return <DataGridTableEmpty table={table} />
  }

  const hasCenterRows = centerRows.length > 0
  const showFetchingRow = isInfiniteMode && isFetchingMore
  const showCompleteRow = isInfiniteMode && hasMore === false && totalRows > 0
  const hasMiddleSection = hasCenterRows || showFetchingRow || showCompleteRow
  const leadingSpacerHeight =
    isVirtualizationEnabled && hasCenterRows && virtualItems.length > 0
      ? (virtualItems[0]?.start ?? 0)
      : 0
  const trailingSpacerHeight =
    isVirtualizationEnabled && hasCenterRows && virtualItems.length > 0
      ? Math.max(0, totalSize - (virtualItems[virtualItems.length - 1]?.end ?? 0))
      : 0

  const renderedRows: ReactNode[] = []

  topRows.forEach((row, index) => {
    renderedRows.push(
      <RenderedRowMemo.renderRenderedRow
        key={row.id}
        row={row}
        table={table}
        centerWindow={centerColumnWindow}
        pinnedBoundary={index === topRows.length - 1 && hasMiddleSection ? 'top' : undefined}
      />
    )
  })

  if (isVirtualizationEnabled) {
    if (leadingSpacerHeight > 0) {
      renderedRows.push(
        <DataGridTableVirtualSpacer
          key='virtual-spacer-start'
          table={table}
          height={leadingSpacerHeight}
        />
      )
    }

    virtualItems.forEach((virtualRow) => {
      const row = centerRows[virtualRow.index]

      if (!row) return

      renderedRows.push(
        <RenderedRowMemo.renderRenderedRow
          key={row.id}
          row={row}
          table={table}
          rowRef={measureRowRef}
          rowIndex={virtualRow.index}
          centerWindow={centerColumnWindow}
        />
      )
    })

    if (trailingSpacerHeight > 0) {
      renderedRows.push(
        <DataGridTableVirtualSpacer
          key='virtual-spacer-end'
          table={table}
          height={trailingSpacerHeight}
        />
      )
    }
  } else {
    centerRows.forEach((row, rowIndex) => {
      renderedRows.push(
        <RenderedRowMemo.renderRenderedRow
          key={row.id}
          row={row}
          table={table}
          rowIndex={rowIndex}
          centerWindow={centerColumnWindow}
        />
      )
    })
  }

  if (showFetchingRow) {
    renderedRows.push(
      <DataGridTableVirtualStatusRow key='virtual-status-loading' table={table}>
        <div {...stylex.props(s3.statusInner)}>
          <Spinner style={s3.spinner} />
          {loadingMoreMessage}
        </div>
      </DataGridTableVirtualStatusRow>
    )
  }

  if (showCompleteRow) {
    renderedRows.push(
      <DataGridTableVirtualStatusRow key='virtual-status-complete' table={table} compact>
        {allRowsLoadedMessage}
      </DataGridTableVirtualStatusRow>
    )
  }

  bottomRows.forEach((row, index) => {
    renderedRows.push(
      <RenderedRowMemo.renderRenderedRow
        key={row.id}
        row={row}
        table={table}
        centerWindow={centerColumnWindow}
        pinnedBoundary={
          index === 0 && (topRows.length > 0 || hasMiddleSection) ? 'bottom' : undefined
        }
      />
    )
  })

  return <>{renderedRows}</>
}

function DataGridTableVirtual<TData extends object>({
  table,
  height,
  estimateSize = 48,
  overscan = 10,
  scrollBehavior = 'auto',
  scrollToRowAlign = 'auto',
  scrollToRowIndex,
  columnVirtualizerOptions,
  scrollToColumnAlign = 'auto',
  scrollToColumnIndex,
  footerContent,
  renderHeader = true,
  onFetchMore,
  isFetchingMore = false,
  hasMore,
  fetchMoreOffset = 0,
  virtualizerOptions
}: DataGridTableVirtualProps<TData>) {
  const { i18n, props } = useDataGrid<TData>()
  // Memoized virtual body: skips re-renders during an active column resize.
  // Column widths update via CSS variables on the <table> element, so the
  // browser handles width changes without React re-renders. A cell-selection
  // drag gets the same treatment: painting goes through each cell's own
  // Subscribe, and the virtualizer re-renders itself from inside the memo
  // boundary, so parent-driven reconciliation during the drag is waste. The
  // memoized wrapper is hoisted to module scope (`MemoizedVirtualBody`).
  const mergedHeaderGroups = getDataGridTableMergedHeaderGroups(table)
  const hasRightPinnedColumns = hasDataGridTableRightPinnedColumns(table)
  const centerVisibleColumns = table.getCenterVisibleLeafColumns()
  // Column windows only where the geometry is provable: a fixed table
  // layout (undefined defaults to fixed; the colgroup then owns every
  // width, so colSpan spacers cannot drift) and a single ungrouped header
  // row (a colSpan group cannot be windowed). Anything else falls back to
  // full-column rendering silently, the same posture as row virtualization
  // toward unsupported shapes.
  const columnVirtualizationActive =
    columnVirtualizerOptions?.enabled === true &&
    props.tableLayout?.width !== 'auto' &&
    mergedHeaderGroups.length === 1 &&
    (mergedHeaderGroups[0]?.headers.every((header) => header.colSpan <= 1) ?? false)
  const { topRows, centerRows, bottomRows } = getDataGridTableRowSections(
    table,
    props.tableLayout?.rowsPinnable
  )
  const isInfiniteMode = typeof onFetchMore === 'function'
  const [viewportElements, setViewportElements] = useState<DataGridTableVirtualScrollElements>({
    containerElement: null,
    scrollElement: null
  })

  const {
    estimateSize: customEstimateSize,
    getItemKey: customGetItemKey,
    getScrollElement: customGetScrollElement,
    measureElement: customMeasureElement,
    overscan: customOverscan,
    ...virtualizerOptionsRest
  } = virtualizerOptions ?? {}

  const isVirtualizationEnabled = virtualizerOptions?.enabled !== false
  const loadingMoreMessage =
    props.fetchingMoreMessage || props.loadingMessage || i18n.labels.loading
  const allRowsLoadedMessage = props.allRowsLoadedMessage || i18n.labels.allRowsLoaded

  const handleViewportRef = useCallback((node: HTMLDivElement | null) => {
    setViewportElements({
      containerElement: node,
      scrollElement: node ? (getDataGridScrollAreaViewport(node) ?? node) : null
    })
  }, [])

  const usesExternalScrollArea =
    viewportElements.scrollElement !== null &&
    viewportElements.scrollElement !== viewportElements.containerElement

  const resolveScrollElement = useCallback(() => {
    if (customGetScrollElement) {
      return customGetScrollElement(viewportElements)
    }

    return viewportElements.scrollElement
  }, [customGetScrollElement, viewportElements])

  const resolveItemKey = useCallback(
    (index: number) => {
      const row = centerRows[index]

      if (!row) return index

      return customGetItemKey?.(index, row) ?? row.id ?? index
    },
    [centerRows, customGetItemKey]
  )

  const resolveEstimateSize = useCallback(
    (index: number) => {
      const row = centerRows[index]

      return row ? (customEstimateSize?.(index, row) ?? estimateSize) : estimateSize
    },
    [centerRows, customEstimateSize, estimateSize]
  )

  const virtualizer = useVirtualizer({
    count: centerRows.length,
    getScrollElement: resolveScrollElement,
    getItemKey: resolveItemKey,
    estimateSize: resolveEstimateSize,
    overscan: customOverscan ?? overscan,
    measureElement: customMeasureElement,
    ...virtualizerOptionsRest
  }) as DataGridTableVirtualizerInstance

  // Horizontal offsets invert in RTL; the virtualizer must be told.
  const isRtl = useMemo(
    () =>
      viewportElements.containerElement
        ? getComputedStyle(viewportElements.containerElement).direction === 'rtl'
        : false,
    [viewportElements.containerElement]
  )

  const resolveColumnKey = useCallback(
    (index: number) => centerVisibleColumns[index]?.id ?? index,
    [centerVisibleColumns]
  )

  const resolveColumnEstimateSize = useCallback(
    (index: number) => centerVisibleColumns[index]?.getSize() ?? 0,
    [centerVisibleColumns]
  )

  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    isRtl,
    count: columnVirtualizationActive ? centerVisibleColumns.length : 0,
    getScrollElement: resolveScrollElement,
    getItemKey: resolveColumnKey,
    estimateSize: resolveColumnEstimateSize,
    overscan: columnVirtualizerOptions?.overscan ?? 3
  })

  // Column sizes are exact reads of getSize(), never DOM-measured, so a
  // resize commit or a visibility/order/pinning change must resync the
  // virtualizer's cached sizes by hand.
  useEffect(() => {
    if (columnVirtualizationActive) columnVirtualizer.measure()
  }, [
    columnVirtualizationActive,
    columnVirtualizer,
    table.state.columnSizing,
    table.state.columnVisibility,
    table.state.columnOrder,
    table.state.columnPinning
  ])

  const virtualColumns = columnVirtualizationActive ? columnVirtualizer.getVirtualItems() : []
  // The window is a contiguous inclusive [start, end] over the center
  // columns; before the scroll element resolves the item list is empty and
  // the grid renders full-width for that first frame.
  const centerColumnWindow =
    columnVirtualizationActive && virtualColumns.length > 0
      ? {
          start: virtualColumns[0]!.index,
          end: virtualColumns[virtualColumns.length - 1]!.index
        }
      : undefined
  // Primitive bounds for the header memo below: the derived object churns
  // identity every render, these numbers move only when the window moves.
  const centerWindowStart = centerColumnWindow ? centerColumnWindow.start : -1
  const centerWindowEnd = centerColumnWindow ? centerColumnWindow.end : -1
  const centerColumnCount = centerVisibleColumns.length

  const virtualItems = isVirtualizationEnabled ? virtualizer.getVirtualItems() : []
  const totalSize = isVirtualizationEnabled ? virtualizer.getTotalSize() : 0
  const measureRowRef =
    isVirtualizationEnabled && customMeasureElement ? virtualizer.measureElement : undefined
  const resolvedFetchMoreOffset = Math.max(0, fetchMoreOffset)
  const scrollToRowId =
    scrollToRowIndex !== undefined ? centerRows[scrollToRowIndex]?.id : undefined
  const scrollToRowVirtualItem =
    isVirtualizationEnabled && scrollToRowIndex !== undefined
      ? virtualItems.find((item) => item.index === scrollToRowIndex)
      : undefined
  const pendingScrollToRowIndexRef = useRef<number | null>(null)
  const lastScrollRequestRef = useRef<DataGridTableVirtualScrollRequest | null>(null)
  // Latch onFetchMore per row count: virtualItems gets a new identity every
  // scroll frame, so without it the effect fires duplicate page requests
  // before the consumer flips isFetchingMore, and loops at end-of-data when
  // hasMore is never set.
  const fetchMoreFiredAtCountRef = useRef<number | null>(null)
  const lastColumnScrollRequestRef = useRef<DataGridTableColumnScrollRequest | null>(null)

  // Controlled column reveal: same dedupe posture as the row request - the
  // signature keeps ordinary renders from re-scrolling, and exact column
  // sizes mean no post-measure follow-up pass is needed.
  useEffect(() => {
    if (
      !columnVirtualizationActive ||
      scrollToColumnIndex === undefined ||
      scrollToColumnIndex < 0 ||
      scrollToColumnIndex >= centerVisibleColumns.length ||
      !viewportElements.scrollElement
    ) {
      return
    }
    const request: DataGridTableColumnScrollRequest = {
      align: scrollToColumnAlign,
      behavior: scrollBehavior,
      columnId: centerVisibleColumns[scrollToColumnIndex]?.id,
      columnIndex: scrollToColumnIndex,
      scrollElement: viewportElements.scrollElement
    }
    if (isSameDataGridTableColumnScrollRequest(lastColumnScrollRequestRef.current, request)) {
      return
    }
    lastColumnScrollRequestRef.current = request
    columnVirtualizer.scrollToIndex(scrollToColumnIndex, {
      align: scrollToColumnAlign,
      behavior: scrollBehavior === 'smooth' ? 'smooth' : 'auto'
    })
  }, [
    columnVirtualizationActive,
    columnVirtualizer,
    centerVisibleColumns,
    scrollToColumnAlign,
    scrollToColumnIndex,
    scrollBehavior,
    viewportElements.scrollElement
  ])

  // Resolve after every commit so a stable getter can expose a replaced ref;
  // the request signature prevents duplicate scrolling on ordinary renders.
  useEffect(() => {
    const previousRequest = lastScrollRequestRef.current

    if (
      scrollToRowIndex === undefined ||
      scrollToRowIndex < 0 ||
      scrollToRowIndex >= centerRows.length
    ) {
      pendingScrollToRowIndexRef.current = null
      lastScrollRequestRef.current = null

      if (previousRequest) {
        const scrollElement = resolveScrollElement()

        if (scrollElement) {
          scrollDataGridTableToOffset({
            behavior: 'auto',
            scrollElement,
            targetTop: scrollElement.scrollTop,
            virtualizer: isVirtualizationEnabled ? virtualizer : undefined
          })
        }
      }

      return
    }

    const scrollElement = resolveScrollElement()
    const containerElement = viewportElements.containerElement
    if (!containerElement || !scrollElement) return

    const headerSticky = renderHeader && !!props.tableLayout?.headerSticky
    const nextRequest: DataGridTableVirtualScrollRequest = {
      align: scrollToRowAlign,
      behavior: scrollBehavior,
      containerElement,
      headerSticky,
      isVirtualizationEnabled,
      rowId: scrollToRowId,
      rowIndex: scrollToRowIndex,
      scrollElement
    }

    if (isSameDataGridTableScrollRequest(previousRequest, nextRequest)) return

    pendingScrollToRowIndexRef.current = null

    const rowWasHandled = scrollDataGridTableRowIntoView({
      align: scrollToRowAlign,
      behavior: scrollBehavior,
      cancelPendingScroll: previousRequest !== null,
      containerElement,
      headerSticky,
      rowIndex: scrollToRowIndex,
      scrollElement,
      virtualizer: isVirtualizationEnabled ? virtualizer : undefined
    })

    if (rowWasHandled) {
      lastScrollRequestRef.current = nextRequest
      return
    }

    if (!isVirtualizationEnabled) return

    pendingScrollToRowIndexRef.current = scrollToRowIndex
    lastScrollRequestRef.current = nextRequest
    virtualizer.scrollToIndex(scrollToRowIndex, {
      align: scrollToRowAlign,
      behavior: scrollBehavior
    })
  })

  useEffect(() => {
    if (
      !isVirtualizationEnabled ||
      scrollToRowIndex === undefined ||
      pendingScrollToRowIndexRef.current !== scrollToRowIndex ||
      !scrollToRowVirtualItem
    ) {
      return
    }

    const rowWasHandled = scrollDataGridTableRowIntoView({
      align: scrollToRowAlign,
      behavior: 'auto',
      cancelPendingScroll: true,
      containerElement: viewportElements.containerElement,
      headerSticky: renderHeader && !!props.tableLayout?.headerSticky,
      rowIndex: scrollToRowIndex,
      scrollElement: resolveScrollElement(),
      virtualizer
    })

    if (rowWasHandled) {
      pendingScrollToRowIndexRef.current = null
    }
  }, [
    isVirtualizationEnabled,
    props.tableLayout?.headerSticky,
    renderHeader,
    resolveScrollElement,
    scrollToRowAlign,
    scrollToRowIndex,
    scrollToRowVirtualItem,
    virtualizer,
    viewportElements.containerElement
  ])

  // The last rendered row index as a primitive: `virtualItems` churns identity
  // every render (the virtualizer returns a fresh array), the index moves only
  // when the scroll window actually moves, which is the event that matters.
  const lastVirtualIndex =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1

  useEffect(() => {
    if (!isVirtualizationEnabled || !isInfiniteMode || hasMore === false || isFetchingMore) {
      return
    }

    if (lastVirtualIndex < 0) return

    if (fetchMoreFiredAtCountRef.current === centerRows.length) return

    if (lastVirtualIndex >= centerRows.length - 1 - resolvedFetchMoreOffset) {
      fetchMoreFiredAtCountRef.current = centerRows.length
      onFetchMore?.()
    }
  }, [
    centerRows.length,
    hasMore,
    isFetchingMore,
    isInfiniteMode,
    isVirtualizationEnabled,
    lastVirtualIndex,
    onFetchMore,
    resolvedFetchMoreOffset
  ])

  // The header re-renders only when its real inputs move: the table
  // wrapper (any table state change recreates it), the layout props, and
  // the column window. A scroll frame changes none of them, so the whole
  // sortable-header subtree is reused instead of rebuilt per frame.
  const headerNode = useMemo(() => {
    if (!renderHeader) return null
    // Rebuilt from the primitive bounds; the outer object churns identity
    // every render and cannot be a dependency.
    const activeWindow =
      centerWindowStart >= 0 ? { start: centerWindowStart, end: centerWindowEnd } : undefined
    return (
      <DataGridTableHead>
        {mergedHeaderGroups.map((headerGroup) => (
          <DataGridTableHeadRow key={headerGroup.id} rowId={headerGroup.id}>
            {/* Under an active column window the single ungrouped header
                        row is bucketed start / windowed center / end, with each
                        off-window flank one colSpan spacer sized by the intact
                        colgroup - the same shape the body rows take. */}
            {activeWindow
              ? headerGroup.headers
                  .filter((header) => header.column.getIsPinned() === 'start')
                  .map((header) => (
                    <DataGridTableHeadRowCell header={header} table={table} key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                      {props.tableLayout?.columnsResizable && header.column.getCanResize() && (
                        <DataGridTableHeadRowCellResize header={header} table={table} />
                      )}
                    </DataGridTableHeadRowCell>
                  ))
              : null}
            {activeWindow && activeWindow.start > 0 ? (
              <th
                aria-hidden='true'
                data-slot='data-grid-table-virtual-col-spacer'
                colSpan={activeWindow.start}
                {...stylex.props(s3.placeholderCell)}
              />
            ) : null}
            {activeWindow
              ? headerGroup.headers
                  .filter((header) => !header.column.getIsPinned())
                  .slice(activeWindow.start, activeWindow.end + 1)
                  .map((header) => (
                    <DataGridTableHeadRowCell header={header} table={table} key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                      {props.tableLayout?.columnsResizable && header.column.getCanResize() && (
                        <DataGridTableHeadRowCellResize header={header} table={table} />
                      )}
                    </DataGridTableHeadRowCell>
                  ))
              : null}
            {activeWindow && centerColumnCount - 1 - activeWindow.end > 0 ? (
              <th
                aria-hidden='true'
                data-slot='data-grid-table-virtual-col-spacer'
                colSpan={centerColumnCount - 1 - activeWindow.end}
                {...stylex.props(s3.placeholderCell)}
              />
            ) : null}
            {!activeWindow &&
              headerGroup.headers
                .filter((header) => header.column.getIsPinned() !== 'end')
                .map((header) => {
                  const { column } = header

                  return (
                    <DataGridTableHeadRowCell header={header} table={table} key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                      {props.tableLayout?.columnsResizable && column.getCanResize() && (
                        <DataGridTableHeadRowCellResize header={header} table={table} />
                      )}
                    </DataGridTableHeadRowCell>
                  )
                })}
            {props.tableLayout?.columnsResizable && hasRightPinnedColumns ? (
              <DataGridTableFillHeadCell table={table} />
            ) : null}
            {headerGroup.headers
              .filter((header) => header.column.getIsPinned() === 'end')
              .map((header) => {
                const { column } = header

                return (
                  <DataGridTableHeadRowCell header={header} table={table} key={header.id}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                    {props.tableLayout?.columnsResizable && column.getCanResize() && (
                      <DataGridTableHeadRowCellResize header={header} table={table} />
                    )}
                  </DataGridTableHeadRowCell>
                )
              })}
            {props.tableLayout?.columnsResizable && !hasRightPinnedColumns ? (
              <DataGridTableFillHeadCell table={table} />
            ) : null}
          </DataGridTableHeadRow>
        ))}
      </DataGridTableHead>
    )
  }, [
    renderHeader,
    table,
    mergedHeaderGroups,
    centerWindowStart,
    centerWindowEnd,
    centerColumnCount,
    props.tableLayout,
    hasRightPinnedColumns
  ])

  return (
    <DataGridTableViewport
      table={table}
      viewportRef={handleViewportRef}
      style={
        usesExternalScrollArea
          ? undefined
          : {
              height,
              overflow: 'auto',
              position: 'relative',
              // Standalone mode: this node IS the scroll container, so it
              // must stay at its parent's width (not the resizable table
              // width) or horizontal scrolling becomes impossible.
              width: 'auto'
            }
      }
    >
      <DataGridTableBase table={table}>
        {headerNode}

        {renderHeader && (props.tableLayout?.stripped || !props.tableLayout?.rowBorder) && (
          <DataGridTableRowSpacer />
        )}

        <DataGridTableBody>
          <MemoizedVirtualBody.renderVirtualBody
            table={table}
            topRows={topRows}
            centerRows={centerRows}
            bottomRows={bottomRows}
            virtualItems={virtualItems}
            totalSize={totalSize}
            isVirtualizationEnabled={isVirtualizationEnabled}
            isInfiniteMode={isInfiniteMode}
            isFetchingMore={isFetchingMore}
            hasMore={hasMore}
            loadingMoreMessage={loadingMoreMessage}
            allRowsLoadedMessage={allRowsLoadedMessage}
            measureRowRef={measureRowRef}
            centerColumnWindow={centerColumnWindow}
          />
          {/* Same appended region as the standard body, so onRowCreate and
              a consumer draft work in the virtual layout too. */}
          {props.appendRow}
          <DataGridTableAddRow table={table} />
        </DataGridTableBody>

        {footerContent && <DataGridTableFoot>{footerContent}</DataGridTableFoot>}
      </DataGridTableBase>
    </DataGridTableViewport>
  )
}

export { DataGridTableVirtual }
export type {
  DataGridTableVirtualScrollAlignment,
  DataGridTableVirtualProps,
  DataGridTableVirtualScrollElements,
  DataGridTableVirtualizerOptions
}
