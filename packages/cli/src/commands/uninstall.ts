// @cpt-flow:cpt-frontx-flow-template-resolution-uninstall:p1
// @cpt-dod:cpt-frontx-dod-template-resolution-uninstall-from-inventory:p1
import { TemplateInventory } from '../inventory/TemplateInventory';

export interface UninstallCommandResult {
  ok: boolean;
  message: string;
}

/** Removes an installed template from the local inventory by its identity. */
export async function uninstallCommand(identity: string, inventory: TemplateInventory): Promise<UninstallCommandResult> {
  // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-lookup
  // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-remove
  const result = await inventory.uninstall(identity);
  // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-remove
  // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-lookup

  // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-unknown-check
  if (!result.ok) {
    // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-unknown-fail
    return { ok: false, message: result.error.message };
    // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-unknown-fail
  }
  // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-unknown-check

  const { name, referencedBy } = result.value;
  let message = `Uninstalled ${name}.`;
  // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-referrers-check
  if (referencedBy.length > 0) {
    // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-referrers-name
    message += ` Installed templates that reference it: ${referencedBy.join(', ')}. They were left in place.`;
    // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-referrers-name
  }
  // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-referrers-check

  // @cpt-begin:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-success
  return { ok: true, message };
  // @cpt-end:cpt-frontx-flow-template-resolution-uninstall:p1:inst-uninstall-success
}
