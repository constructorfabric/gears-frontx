import type { ComponentType } from 'react';

import { DataGridHeaderCellLabel } from './data-grid-header-cell-label';

/**
 * The label renderers the kit itself registers for the `header-cell-label` name: the ones whose
 * label the header cell's range read measures, because each lays the label text out inline in the
 * cell's own content span, with no box or margin of its own outside that read. The default label
 * is registered with every grid (see the table service's default components), and the order plugin
 * registers its own (see `registerKitHeaderCellLabel`). A registration of another kind -- a
 * consumer's component -- may lay the label out in a box of its own whose leading margin and own
 * box the range read does not follow, so a grid running one leaves its widthless columns
 * unmeasured and its floor unwritten (see `measuresHeaderLabel` and `computeTableMinInlineSize`).
 */
// The registry stores components as `ComponentType<never>` (a class component is not assignable
// to it, see the table service's registration), so the set holds the same loose form and the
// identity check is what the membership test needs.
const kitHeaderCellLabels = new Set<ComponentType<never>>([DataGridHeaderCellLabel]);

/**
 * Records a kit-internal label renderer as one the range read measures. The order plugin calls
 * this when it registers its own label, so a grid running that plugin stays covered without this
 * module importing the plugin.
 */
export function registerKitHeaderCellLabel(component: ComponentType<never>): void {
  kitHeaderCellLabels.add(component);
}

/** Whether the registered renderer is one the kit ships and the range read measures. */
export function isKitHeaderCellLabel(component: ComponentType<never> | undefined): boolean {
  return component !== undefined && kitHeaderCellLabels.has(component);
}
