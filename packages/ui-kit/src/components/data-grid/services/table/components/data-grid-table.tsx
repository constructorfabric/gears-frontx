import { cx } from 'class-variance-authority';
import type { CSSProperties, ReactNode } from 'react';
import { Table } from '../../../../table/public.js';
import type { DataGridItem } from '../../../data-grid-types';
import { useDataGridLabel } from '../../core/data-grid-label-context';
import { useTableService } from '../table-context';
import type { DataGridTableLayout } from '../table-types';
import styles from './data-grid-table.module.css';
import { DataGridTableBody } from './data-grid-table-body';
import { DataGridTableHeader } from './data-grid-table-header';
import { DataGridTableSlot } from './data-grid-table-slot';

const layoutClassMap: Record<DataGridTableLayout, string> = {
  fixed: styles.layoutFixed,
  auto: styles.layoutAuto,
};

export function DataGridTable<TItem extends DataGridItem>() {
  const tableService = useTableService<TItem>();
  const label = useDataGridLabel();

  const hasGroups = tableService.useHasGroups();
  const subheaderSlots = tableService.useSlots('subheader');
  const footerSlots = tableService.useSlots('footer');
  const tableLayout = tableService.useTableLayout();
  const stickyHeader = tableService.useStickyHeader();
  const measuredFloor = tableService.useTableMinInlineSize();

  /*
   * Under the fixed layout the table's minimum inline size is the definite pixel tracks plus the
   * measured header-label widths of the trackless columns, whatever the container's width: the
   * fixed algorithm gives the trackless columns only what the container has left after the tracks,
   * and an engine that does not count header labels in a fixed table's own floor can leave them
   * nothing at all. The floor is written on the table for the engine to read; an engine that counts
   * the labels itself reaches the same table on its own, since the sum is what its own floor
   * computes. The variable is written only while the sum accounts for every visible column: every
   * trackless column is one the header cells measure and has its measurement, and every other
   * column has a definite pixel track. Anything else -- a percent or negative or non-px track, a
   * custom header component, a wrapping label, a widthless extra column, a measurement that has
   * not landed, any column group -- leaves the variable unwritten and the engine's own floor
   * standing. Where the variable is written, the engine's own floor is never wider than the sum
   * (an engine that counts the labels reaches it, one that does not stays below it), so the
   * measured floor only ever raises the table's minimum.
   */
  const measuredFloorStyle: CSSProperties | undefined =
    measuredFloor !== null && measuredFloor > 0
      ? ({ '--_data-grid-measured-min-inline-size': `${measuredFloor}px` } as CSSProperties)
      : undefined;

  const ContentWrapper = tableService.useComponent<{ children?: ReactNode }>('content');

  return (
    // eslint-disable-next-line react-hooks/static-components -- ContentWrapper comes from the grid's component registry (a store lookup), so it is the same component on every render; the rule cannot see through the lookup.
    <ContentWrapper>
      <Table
        stickyHeader={stickyHeader}
        label={label}
        containerClassName={styles.tableWrapper}
        className={cx(styles.table, layoutClassMap[tableLayout], hasGroups && styles.tableBordered)}
        style={measuredFloorStyle}
      >
        <DataGridTableHeader />
        <DataGridTableSlot slots={subheaderSlots} />
        <DataGridTableBody />
        <DataGridTableSlot slots={footerSlots} />
      </Table>
    </ContentWrapper>
  );
}
