// @cpt-flow:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-declared-skill-surface:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-verification-entry-point:p1
// @cpt-state:cpt-frontx-state-ai-project-scaffolding-plan-lifecycle:p2
// @cpt-flow:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-default-source-trigger:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-guided-modification-only:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-staged-step-guideline:p1
// @cpt-flow:cpt-frontx-flow-ai-project-scaffolding-setup:p1
// @cpt-algo:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1
// @cpt-algo:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1
// @cpt-algo:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-setup-command-surface:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-registered-entry-wording:p1
// @cpt-dod:cpt-frontx-dod-ai-project-scaffolding-removal-explicit-only:p1
// @cpt-dod:cpt-frontx-dod-ai-kit-packaging-default-source-resource:p1

// Checks over the shipped setup and routing documents. A skill document is prose,
// so the behaviour a numbered instruction specifies is realised by a statement in
// it; each check below reads the document text and answers whether that statement
// is there. Every check fails when its statement is removed. A result maps an
// instruction slug to whether the document states it; `unmetStatements` lists the
// slugs that fail.

export type CheckResult = Record<string, boolean>;

export function unmetStatements(result: CheckResult): string[] {
  return Object.entries(result)
    .filter(([, met]) => !met)
    .map(([slug]) => slug);
}

const flat = (text: string): string => text.replace(/\s+/g, ' ');

// The text of one heading's section, flattened, from the heading to the next
// level-2 or level-3 heading; empty when the heading is absent.
function sectionOf(document: string, heading: string): string {
  const body = flat(document);
  const start = body.indexOf(heading);
  if (start < 0) return '';
  const rest = body.slice(start + heading.length);
  const next = rest.search(/ #{2,3} /);
  return next < 0 ? rest : rest.slice(0, next);
}

const has = (text: string, ...needles: string[]): boolean => text !== '' && needles.every((n) => text.includes(n));

const STEP_CLI = '## Step 1 - Check the CLI and learn its version';
const STEP_LIST = '## Step 2 - Tell the person which templates are registered';
const STEP_SOURCE = '## Step 3 - Register and refresh a source';
const PROCEDURE = '## The default-source procedure';
const WORDING = '### How a registered template is presented';
const REMOVAL = '## Removal, only on explicit request';
const FINISH = '## Finish';

export function checkRoutingSetupRow(skillDocument: string): CheckResult {
  const begin = skillDocument.indexOf('<!-- frontx:routing:begin -->');
  const end = skillDocument.indexOf('<!-- frontx:routing:end -->');
  const rows = (skillDocument.slice(begin, end).match(/^\|.*$/gm) ?? []).filter((line) => line.includes('`frontx_setup`'));
  const cells = rows.length === 1 ? rows[0].split('|').slice(1, 3) : [];
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-if-setup
  result['inst-rr-if-setup'] = cells.length === 2 && cells[0].includes('See which templates are registered, register or refresh a source of templates, or remove a template or a source');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-if-setup
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-return-setup
  result['inst-rr-return-setup'] = cells.length === 2 && /^`frontx_setup` - /.test(cells[1].trim());
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-return-setup
  return result;
}

export function checkSetupFlow(document: string): CheckResult {
  const frontmatter = document.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const cli = sectionOf(document, STEP_CLI);
  const list = sectionOf(document, STEP_LIST);
  const source = sectionOf(document, STEP_SOURCE);
  const removal = sectionOf(document, REMOVAL);
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-invoke
  result['inst-su-invoke'] = has(
    flat(frontmatter),
    'Applies when a person wants to see which templates are registered on this machine, register a source of templates, bring a registered source up to date, or remove a template or a source',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-invoke
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-check-cli
  result['inst-su-check-cli'] = has(cli, 'frontx version', 'Carry the version into what you tell the person');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-check-cli
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-no-cli
  result['inst-su-if-no-cli'] = has(cli, 'When `frontx version` cannot be run');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-no-cli
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-no-cli
  result['inst-su-return-no-cli'] = has(
    cli,
    'say in plain words that the `frontx` command-line tool is not available on this machine, and invoke no other `frontx` command',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-no-cli
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-list-templates
  result['inst-su-list-templates'] =
    has(list, 'frontx list --json', 'Obtain the registered templates only this way', 'presenting each as the next section states', 'When none is registered, say so') &&
    flat(document).includes('do not read its inventory or source storage on disk');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-list-templates
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-register
  result['inst-su-if-register'] = has(source, 'When the person asks to register a source of templates, or the default-source procedure below calls for it');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-register
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-add-and-refresh
  result['inst-su-add-and-refresh'] = has(
    source,
    'frontx source add <address>',
    'frontx source refresh <source identity> --json',
    'the address the person gave, or the address read from the default source data file',
    'is the source identity: the address without its `@<ref>` segment',
    "a record's `name` is its source identity",
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-add-and-refresh
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-source-failed
  result['inst-su-if-source-failed'] = has(source, 'When either command exits non-zero');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-source-failed
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-source-failed
  result['inst-su-return-source-failed'] = has(
    source,
    'return the reason it reported, worded as it reported it, invoke no further command for that source, and do not retry',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-source-failed
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-skip
  result['inst-su-foreach-skip'] = has(
    source,
    'For each entry of `skipped` (each carries `address` and `reason`, and may carry `name`, `description` and `heldFrom`)',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-skip
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-skip
  // Three cases: the skipped template described, or named when it has no
  // description; a kept template only when `heldFrom` says one is installed; and
  // otherwise no kept template, with the CLI's own reason relayed.
  result['inst-su-relay-skip'] =
    has(
      source,
      'tell the person in plain words which template was not added and why',
      "Say what the skipped template is for from the record's `description`",
      "When `description` is absent, name the template by the record's `name`, or by its `address` when `name` is absent too, and say that it declares no description or could not be read",
    ) &&
    has(
      source,
      'When `heldFrom` is present, the template identity is already installed from another address: say that the one already installed was kept',
      "describing it as above from its own `frontx list --json` record, the one whose `name` equals the skipped record's `name`",
      'The first one registered wins and the refresh continues',
    ) &&
    has(source, "When `heldFrom` is absent, there is no kept template, so claim none: relay the record's `reason` as the CLI worded it") &&
    !/which template was kept/.test(source);
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-skip
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-left-alone
  result['inst-su-foreach-left-alone'] = has(source, 'For each identity in `leftAlone`');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-left-alone
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-left-alone
  result['inst-su-relay-left-alone'] =
    has(source, 'tell the person in plain words that this template was installed directly and was left as it is') &&
    has(source, 'Present those templates as above, from their own `frontx list --json` records');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-left-alone
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-left-source
  result['inst-su-foreach-left-source'] = has(source, 'For each identity in `leftSource`');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-foreach-left-source
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-left-source
  result['inst-su-relay-left-source'] =
    has(source, 'tell the person that the source no longer publishes it and that it was kept') &&
    has(source, 'Present those templates as above, from their own `frontx list --json` records');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-left-source
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-nothing-registered
  result['inst-su-if-nothing-registered'] = has(
    source,
    'When `registered` and `skipped` are both empty and `frontx list --json` shows no template registered after the refresh',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-nothing-registered
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-nothing-registered
  result['inst-su-relay-nothing-registered'] = has(
    source,
    'tell the person that the source published no templates at that ref; when `status` is `failed`, relay the record\'s `error` as the CLI worded it instead',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-relay-nothing-registered
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-report-registered
  result['inst-su-report-registered'] = has(source, 'tell the person which templates the refresh registered, presented as above');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-report-registered
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-remove
  result['inst-su-if-remove'] = has(removal, "Enter this section only when the person's own words ask to remove a template or a source");
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-if-remove
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-remove
  result['inst-su-remove'] = has(removal, 'frontx uninstall <template identity>', 'frontx source remove <source identity>', 'Ask one confirmation question, once');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-remove
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-done
  result['inst-su-return-done'] = has(sectionOf(document, FINISH), 'Return what was done, in plain words');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-setup:p1:inst-su-return-done
  return result;
}

export function checkDefaultSourceProcedure(document: string): CheckResult {
  const p = sectionOf(document, PROCEDURE);
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-read-address
  result['inst-ds-read-address'] = has(
    p,
    'Read its address from the `address` key of `sources/default-source.json` under the installed kit root',
    'That file is the only place the kit names a source',
    "The default source is registered when a `frontx source list --json` record's `name` equals the source identity of the address in the data file and its `ref` equals that address's ref",
    "A record with that `name` and a different `ref` is not the default source as the data file states it: treat the default source as not registered, so the cases that offer to add it apply, and on the person's yes `frontx source add` with the data-file address repoints the registered source to that ref before the refresh",
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-read-address
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-registered
  result['inst-ds-if-none-registered'] = has(p, '**A project is requested and no templates are registered.**');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-registered
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-ask-add
  result['inst-ds-ask-add'] = has(
    p,
    'Ask the person one plain-language question: whether to add the default source of templates, saying that templates will be fetched from it',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-ask-add
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-add-on-yes
  result['inst-ds-add-on-yes'] = has(
    p,
    'Only when the person answers yes, run Step 3 with the address read from the data file',
    'When the person answers no, add nothing, fetch nothing and run no source command',
    "This holds whether or not a source with the default source's identity is already registered: `frontx source add` then reports the source already registered at that ref, or that its ref changed, and in either case the refresh that follows registers the templates it finds missing",
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-add-on-yes
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-match-unregistered
  result['inst-ds-if-none-match-unregistered'] = has(
    p,
    '**Templates are registered, none matches the request, and the default source is not among the registered sources.**',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-match-unregistered
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-offer-add
  result['inst-ds-offer-add'] = has(
    p,
    'Offer to add the default source in plain words, and add it, with its refresh, only when the person says yes. It is never added unasked',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-offer-add
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-match-registered
  result['inst-ds-if-none-match-registered'] = has(p, '**Templates are registered, none matches the request, and the default source is registered.**');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-if-none-match-registered
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-offer-refresh
  result['inst-ds-offer-refresh'] = has(
    p,
    'Offer a refresh of it in plain words, and run `frontx source refresh <source identity>` only when the person says yes. A refresh is never run automatically',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-offer-refresh
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-return
  result['inst-ds-return'] = has(p, 'When a source was added or refreshed, the caller re-reads the registered templates');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-default-source-trigger:p1:inst-ds-return
  return result;
}

export function checkRegisteredTemplateWording(document: string): CheckResult {
  const w = sectionOf(document, WORDING);
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-lead-description
  result['inst-pt-lead-description'] = has(w, "Lead with the record's `description`");
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-lead-description
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-no-description
  result['inst-pt-no-description'] = has(
    w,
    'A record with no `description` is presented by its `name` in place of the description, saying that it declares no description, so it cannot be chosen from a stated intent',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-no-description
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-unreadable
  result['inst-pt-unreadable'] = has(
    w,
    'A record carrying `manifestUnreadable` is presented by its `name` in place of the description, saying that its stored manifest cannot be read and that reinstalling it fixes that',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-unreadable
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-fetched
  result['inst-pt-fetched'] = has(
    w,
    '`fetched on <date> from <source>`',
    'the date is taken from `registeredAt` and the source from `registeringSource`',
    'A directly installed record carries no `registeringSource`',
    'its source is the address the record itself carries in `source`',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-fetched
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-revision
  result['inst-pt-revision'] = has(
    w,
    "Always state a revision, labelled `revision`, taken from the record's `ref`",
    'its first seven characters when `ref` is a full 40-character commit id, otherwise `ref` as it is',
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-revision
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-return
  result['inst-pt-return'] =
    has(sectionOf(document, STEP_LIST), 'presenting each as the next section states') &&
    has(sectionOf(document, STEP_SOURCE), 'presented as above');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-present-registered-template:p1:inst-pt-return
  return result;
}

export function checkRemoval(document: string): CheckResult {
  const r = sectionOf(document, REMOVAL);
  const outside = r === '' ? flat(document) : flat(document).replace(r, '');
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-explicit-only
  result['inst-rm-explicit-only'] =
    has(r, 'Never propose, suggest or offer removal on your own') && !/offer[^.]*\bremov|propos[^.]*\bremov|suggest[^.]*\bremov/i.test(outside);
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-explicit-only
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-name-by-description
  result['inst-rm-name-by-description'] = has(
    r,
    'Name each template by what its description says it is for, never by identity or commit',
    "say which of them stay and which go according to the person's request",
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-name-by-description
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-name-no-description
  result['inst-rm-name-no-description'] = has(r, 'A template with no readable description is named by its template identity, saying that it has no description');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-name-no-description
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-state-unaffected
  result['inst-rm-state-unaffected'] = has(r, 'State that projects already created from the templates are unaffected');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-state-unaffected
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-confirm-once
  result['inst-rm-confirm-once'] = has(r, 'Ask one confirmation question, once');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-confirm-once
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-if-declined
  result['inst-rm-if-declined'] = has(r, 'When the person declines');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-if-declined
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-declined
  result['inst-rm-return-declined'] = has(r, 'remove nothing and invoke no command');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-declined
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-run
  result['inst-rm-run'] = has(
    r,
    '`frontx uninstall <template identity>` removes a template',
    '`frontx source remove` removes a source and keeps the templates it registered',
    'add `--with-templates` only when the person asked for those templates to go as well',
    "The template identity is the `name` of the template's `frontx list --json` record (Step 2); the source identity is the `name` of the source's `frontx source list --json` record (Step 3)",
  );
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-run
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-if-refused
  result['inst-rm-if-refused'] = has(r, 'When the command exits non-zero');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-if-refused
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-refused
  result['inst-rm-return-refused'] = has(r, 'return the reason it reported, worded as it reported it, and do not retry');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-refused
  // @cpt-begin:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-done
  result['inst-rm-return-done'] = has(r, 'tell the person in plain words what was removed');
  // @cpt-end:cpt-frontx-algo-ai-project-scaffolding-remove-on-request:p1:inst-rm-return-done
  return result;
}

// The command-surface definition of done: the setup document names exactly the
// commands the feature lists, names the removal ones only in its removal section,
// and states the no-package, no-storage boundary.
export function checkSetupCommandSurface(document: string): CheckResult {
  const doc = flat(document);
  const removal = sectionOf(document, REMOVAL);
  const outside = removal === '' ? doc : doc.replace(removal, '');
  return {
    'runs-every-command': [
      'frontx version',
      'frontx list --json',
      'frontx source add',
      'frontx source refresh',
      'frontx source list --json',
      'frontx uninstall',
      'frontx source remove',
    ].every((c) => doc.includes(c)),
    'removal-commands-only-on-request': has(removal, 'frontx uninstall', 'frontx source remove') && !/frontx uninstall|frontx source remove/.test(outside),
    'relays-each-skip': /For each entry of `skipped`[\s\S]*which template was not added and why[\s\S]*When `heldFrom` is present[\s\S]*was kept[\s\S]*When `heldFrom` is absent/.test(
      sectionOf(document, STEP_SOURCE),
    ),
    'no-package-no-storage': has(doc, 'Do not import `@gears-frontx/cli`', 'do not read its inventory or source storage on disk') && !/from\s+['"]@gears-frontx\/cli|require\(['"]@gears-frontx\/cli/.test(document),
  };
}

// The default source resource: the data file is one object with one key, `address`,
// holding the declared address.
export function checkDefaultSourceFile(dataFile: string, expectedAddress: string): CheckResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(dataFile);
  } catch {
    parsed = undefined;
  }
  const record = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  return {
    'one-key-address': Object.keys(record).length === 1 && 'address' in record,
    'address-equals-default': record.address === expectedAddress,
  };
}

const SCAF_STEP_LIST = '## Step 1 - Read the selectable set';
const SCAF_HANDOVER = '### When selection finds nothing installed or nothing matched';
const SCAF_PLAN = '## Step 4 - Present the plan before writing anything';
const SCAF_APPLY = '## Step 5 - Apply, through the executable only';
const SCAF_REALIZE = '## Step 7 - Realize the units the intent names';
const SCAF_REPORT = '## Step 8 - Report';
const SCAF_BOUNDARIES = '## Boundaries you must not cross';
const GUIDELINE_CITE = '`guidelines/extension-steps.md`';

// The scaffolding document: the steps of the scaffold-from-intent flow that read the
// inventory, hand over on a refusal, present the plan, apply the staged steps before
// building, and state the residual work.
export function checkScaffoldingFlow(document: string): CheckResult {
  const list = sectionOf(document, SCAF_STEP_LIST);
  const handover = sectionOf(document, SCAF_HANDOVER);
  const plan = sectionOf(document, SCAF_PLAN);
  const realize = sectionOf(document, SCAF_REALIZE);
  const report = sectionOf(document, SCAF_REPORT);
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-read-inventory
  result['inst-sfi-read-inventory'] = has(list, 'frontx list --json', 'manifestUnreadable', 'This command is the only source for the selectable set');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-read-inventory
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-default-source-on-refusal
  result['inst-sfi-default-source-on-refusal'] = has(
    handover,
    'Two refusals hand over: nothing installed (item 1) and nothing matched (items 3 and 5)',
    'Carry out the default-source procedure with the developer\'s answer',
    'section "The default-source procedure"',
    'this document does not restate its cases',
    'read the registered templates again (Step 1) and select again',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-default-source-on-refusal
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-return-refused
  result['inst-sfi-return-refused'] = has(
    handover,
    'return the refusal and its reason to the developer',
    'with no command that writes files invoked other than the source commands the procedure ran on the developer\'s yes',
    'Every other refusal',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-return-refused
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-present-plan
  result['inst-sfi-present-plan'] = has(
    plan,
    'each further template to add, in order',
    'each template dropped as already applied',
    'the residual intent nothing covers',
    'Say it in plain words',
    'section "How a registered template is presented"',
    'labelled revision that section states',
  ) && !plan.includes('seven-character');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-present-plan
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-apply-before-build
  result['inst-sfi-apply-before-build'] = has(
    realize,
    'hand the build to every step an applied bundle declares for that point',
    `The rule for those steps is stated once, in the staged-step guideline (${GUIDELINE_CITE}); follow it there`,
    'This document holds no copy of it',
  ) && !document.includes('before-build');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-apply-before-build
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-report-residual
  result['inst-sfi-report-residual'] = has(
    report,
    'stated to the developer in plain language',
    'each item naming what was not done and why',
    'a next step offered for it',
    'no applied template\'s content is modified to deliver it',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-report-residual
  return result;
}

// The definitions of done the scaffolding document and the guideline realise together.
export function checkScaffoldingDefinitions(scaffolding: string, routing: string, guideline: string): CheckResult {
  const boundaries = sectionOf(scaffolding, SCAF_BOUNDARIES);
  const realize = sectionOf(scaffolding, SCAF_REALIZE);
  const apply = sectionOf(scaffolding, SCAF_APPLY);
  const handover = sectionOf(scaffolding, SCAF_HANDOVER);
  const routingSection = routing.slice(routing.indexOf('<!-- frontx:routing:begin -->'), routing.indexOf('<!-- frontx:routing:end -->'));
  const flatGuideline = flat(guideline);
  return {
    'default-source-trigger': has(handover, 'frontx_setup', 'section "The default-source procedure"') && !/Only when the person answers yes|never added unasked/.test(flat(scaffolding)) && !scaffolding.includes('sources/default-source.json'),
    'guided-modification-only':
      has(boundaries, '**Modify code only as guided by an applied template.**', 'Nothing is written free-form into the project') &&
      has(realize, 'Code is modified here only as guided by an applied template', 'nothing is written free-form into the project') &&
      has(apply, 'frontx seed <identity> <targetDir>', 'frontx add <identity> <targetDir>'),
    'staged-step-guideline':
      has(
        flatGuideline,
        '`"stage": "before-build"`',
        'All declared steps finish before any unit is realized',
        'UTF-16 code-unit order',
        'A step may end the turn',
        'The base keeps no progress record of its own',
        'What enters the intent stated for a unit from a step is only the result the step explicitly returns',
        'If the requested prerequisite remains unmet, explain the limitation and ask how to proceed without realizing the unit',
      ) &&
      !routingSection.includes('before-build') &&
      !scaffolding.includes('before-build') &&
      flat(routingSection).includes(GUIDELINE_CITE) &&
      flat(scaffolding).includes(GUIDELINE_CITE),
  };
}

export function checkRoutingCarry(skillDocument: string): CheckResult {
  const begin = skillDocument.indexOf('<!-- frontx:routing:begin -->');
  const end = skillDocument.indexOf('<!-- frontx:routing:end -->');
  const routing = flat(skillDocument.slice(begin, end));
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-carry-before-build
  result['inst-rr-carry-before-build'] =
    begin >= 0 &&
    routing.includes('it goes to `frontx_project_scaffolding` first') &&
    routing.includes('does not replace that route or precede it') &&
    routing.includes(`stated once, in ${GUIDELINE_CITE}`) &&
    !routing.includes('before-build');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-carry-before-build
  return result;
}

const VERIFY_OUTCOME = '## Outcome';

// The routing row that serves a request to check a project's interface.
export function checkRoutingVerifyRow(skillDocument: string): CheckResult {
  const begin = skillDocument.indexOf('<!-- frontx:routing:begin -->');
  const end = skillDocument.indexOf('<!-- frontx:routing:end -->');
  const rows = (skillDocument.slice(begin, end).match(/^\|.*$/gm) ?? []).filter((line) => line.includes('`frontx_ui_verification`'));
  const cells = rows.length === 1 ? rows[0].split('|').slice(1, 3) : [];
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-if-verify
  result['inst-rr-if-verify'] = cells.length === 2 && cells[0].includes('Verify the interface of a project in a browser');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-if-verify
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-return-verify
  result['inst-rr-return-verify'] = cells.length === 2 && /^`frontx_ui_verification` - /.test(cells[1].trim());
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-route-request:p1:inst-rr-return-verify
  return result;
}

// The verification document: how the entry point is reached, what it reads and runs,
// and how it reports. The checklist text is read for its own reporting rule.
export function checkVerificationFlow(document: string, checklist: string): CheckResult {
  const body = flat(document);
  const outcome = sectionOf(document, VERIFY_OUTCOME);
  const frontmatter = /^---\nname: ui-verification\ndescription: "(.+)"\n---\n/.exec(document);
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-invoke
  result['inst-vi-invoke'] =
    frontmatter !== null &&
    frontmatter[1].length > 0 &&
    has(
      body,
      'reached in two ways',
      'from the scaffolding flow, where a covering extension skill of an applied template declares a check that is performed in a browser',
      "by a person's request to verify a project's interface",
      'the base kit assumes no user interface of an applied template',
    );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-invoke
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-walk
  result['inst-vi-walk'] = has(
    body,
    '**Read it in full, once, before the browser walk begins.**',
    'the `frontx_verification_checklist` resource',
    '**The walk runs the shipped driver.**',
    'the `frontx_verify_walk` resource',
    'skills/ui-verification/scripts/verify-walk.mjs',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-walk
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-report-checklist
  result['inst-vi-report-checklist'] =
    has(outcome, 'reported against the checklist, one category at a time', "a pass is claimed only for what the walk's own result establishes") &&
    has(body, '**A PASS line in the report may be written only against items this run actually read**') &&
    has(flat(checklist), 'The report carries one status line per category');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-report-checklist
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-if-failed
  result['inst-vi-if-failed'] = has(outcome, '**If the walk or a checklist category reports a failure**');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-if-failed
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-return-failed
  result['inst-vi-return-failed'] = has(outcome, 'report the project as **not verified**', "relay the failure's own output unreinterpreted", 'attempt no correction retry');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-return-failed
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-return-verified
  result['inst-vi-return-verified'] = has(outcome, 'Otherwise report the project as verified, with the checklist report');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-verify-interface:p1:inst-vi-return-verified
  return result;
}

// The scaffolding document's side of verification: a declared browser check is conducted
// through the verification entry point, no browser walk happens without one, and a failed
// declared verification ends the flow as not verified.
export function checkScaffoldingVerification(document: string): CheckResult {
  const body = flat(document);
  const realize = sectionOf(document, SCAF_REALIZE);
  const failureAt = realize.indexOf('**If a declared verification fails**');
  const failure = failureAt < 0 ? '' : realize.slice(failureAt);
  const cite = has(
    realize,
    '**When a declared check is performed in a browser, the browser walk is conducted through the verification entry point**',
    '`frontx_ui_verification`',
    'without such a declared check no browser walk happens',
    'the base kit assumes no user interface of an applied template',
  );
  const result: CheckResult = {};
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-verify-realized
  result['inst-sfi-verify-realized'] =
    cite &&
    has(realize, 'Then run the verification the covering skills declare for what they created', 'must not substitute its own') &&
    !body.includes('verification-checklist') &&
    !body.includes('verify-walk');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-verify-realized
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-if-verify-failed
  result['inst-sfi-if-verify-failed'] =
    has(realize, 'a walk that fails is a declared verification that failed') && has(failure, '**If a declared verification fails**, stop there');
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-if-verify-failed
  // @cpt-begin:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-return-verify-failed
  result['inst-sfi-return-verify-failed'] = has(
    failure,
    'applied and realized but **not verified**',
    "relay that verification's own output unreinterpreted",
    'name the units it covered',
    'Do not report scaffolding complete, and do not attempt a correction retry',
  );
  // @cpt-end:cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent:p1:inst-sfi-return-verify-failed
  // @cpt-begin:cpt-frontx-state-ai-project-scaffolding-plan-lifecycle:p1:inst-pl-realized-verified
  result['inst-pl-realized-verified'] =
    cite && has(realize, 'Hand back a project that builds and runs, not one that was merely written') && has(realize, 'run here, before the next unit is started');
  // @cpt-end:cpt-frontx-state-ai-project-scaffolding-plan-lifecycle:p1:inst-pl-realized-verified
  // @cpt-begin:cpt-frontx-state-ai-project-scaffolding-plan-lifecycle:p1:inst-pl-realized-refused
  result['inst-pl-realized-refused'] = has(failure, 'applied and realized but **not verified**', 'unreinterpreted', 'do not attempt a correction retry');
  // @cpt-end:cpt-frontx-state-ai-project-scaffolding-plan-lifecycle:p1:inst-pl-realized-refused
  return result;
}

const VERIFY_REPORT = '## Report';
const VERIFY_REPORT_CITE = '(`frontx_ui_verification`, section "Report")';

// The reporting rules the checklist's items depend on, one statement each: the
// coverage file, the reproduced table, the address outcome, the status walk and its
// verdict line, the attempt record, and the published-figure rules.
const REPORTING_RULES: readonly string[] = [
  '**The completion test for the report is a file on disk.**',
  '**reproduced in full inside the report**',
  "the outcome of sub-step 4's address exercise, one line per realized point",
  '**the per-category status walk of the verification checklist**',
  '**A FAIL on any CRITICAL item decides the verdict line, and no wording gets around it.**',
  '**Every attempt is disclosed, and a retry is only legal disclosed.**',
  '**Walk every category of the checklist, one line each.**',
  '**Publish only numbers a command printed.**',
  '**When no command printed a grand total, the report carries no grand total.**',
  '**Adding the summary lines up yourself is the failure this rule exists to stop.**',
  '**Capture the aggregate run whole, so that rule has something to read.**',
  '**Every figure in the report postdates the last source edit.**',
];

// The definition of done for the verification entry point: the checklist and the driver
// belong to its document and are carried by neither of the scaffolding documents, and
// the reporting rules the checklist's items depend on are stated in its Report section
// and cited, not restated, by the scaffolding report. The checklist's claim that its
// items trace to the verification document names the one exception: the items that
// apply only to a run reached from the scaffolding flow, which cite that document's
// Step 7, where their rule is stated.
export function checkVerificationDefinition(verification: string, scaffolding: string, checklist: string): CheckResult {
  const v = flat(verification);
  const s = flat(scaffolding);
  const c = flat(checklist);
  const report = sectionOf(verification, VERIFY_REPORT);
  const failedItemAt = c.indexOf('### VER-REPORT-004:');
  const failedItem = failedItemAt < 0 ? '' : c.slice(failedItemAt, c.indexOf('### ', failedItemAt + 4));
  return {
    'verification-entry-point':
      has(v, 'verification-checklist.md', 'frontx_verification_checklist', 'frontx_verify_walk', 'verify-walk.mjs', '**not verified**') &&
      !/verification-checklist|verify-walk|frontx_verify_walk|frontx_verification_checklist/.test(s) &&
      has(s, 'conducted through the verification entry point', 'without such a declared check no browser walk happens'),
    'reporting-rules-in-verification':
      has(report, ...REPORTING_RULES) &&
      REPORTING_RULES.every((rule) => !s.includes(rule)) &&
      has(sectionOf(scaffolding, SCAF_REPORT), VERIFY_REPORT_CITE),
    'checklist-traces-qualified':
      has(
        c,
        'every item below traces to a rule already written there, except the VER-REPORT-004 items that apply where the run was reached from the scaffolding flow, which trace to the rule the scaffolding document states in its Step 7',
      ) &&
      has(
        failedItem,
        'On a failing declared verification the project is reported as not verified, with that verification\'s own output relayed unreinterpreted',
        'Where the run was reached from the scaffolding flow, the flow stopped where the verification failed and the project is reported as applied and realized but not verified, as the scaffolding document\'s Step 7 states',
        'Where the run was reached from the scaffolding flow, scaffolding is not reported as complete over a failing gate, as the scaffolding document\'s Step 7 states',
      ) &&
      has(sectionOf(scaffolding, SCAF_REALIZE), '**If a declared verification fails**', 'applied and realized but **not verified**', 'Do not report scaffolding complete'),
  };
}

export interface SkillSurfaceResource {
  readonly id: string;
  readonly kind: string;
  readonly source: string;
  readonly public?: boolean;
}

const ENTRY_POINTS: readonly [string, string, string][] = [
  ['frontx_skill', 'SKILL.md', 'ecosystem'],
  ['frontx_setup', 'skills/setup/SKILL.md', 'setup'],
  ['frontx_project_scaffolding', 'skills/project-scaffolding/SKILL.md', 'project-scaffolding'],
  ['frontx_ui_verification', 'skills/ui-verification/SKILL.md', 'ui-verification'],
];

// The declared skill surface: four public skill resources whose documents carry the
// declared frontmatter names and a non-empty description, and the checklist and driver
// shipped in the verification entry point's directory.
export function checkDeclaredSkillSurface(resources: readonly SkillSurfaceResource[], documents: Readonly<Record<string, string>>): CheckResult {
  const entries = ENTRY_POINTS.map(([id, source, name]) => ({ resource: resources.find((r) => r.id === id), source, name }));
  const frontmatter = (document: string | undefined): string => /^---\n([\s\S]*?)\n---\n/.exec(document ?? '')?.[1] ?? '';
  return {
    'entry-points-declared': entries.every((e) => e.resource?.kind === 'skill' && e.resource.public === true && e.resource.source === e.source),
    'frontmatter-names': entries.every((e) => new RegExp(`^name: ${e.name}$`, 'm').test(frontmatter(documents[e.source]))),
    'applicability-metadata': entries.every((e) => /^description: ".+"$/m.test(frontmatter(documents[e.source]))),
    'verification-files-beside-entry-point':
      resources.find((r) => r.id === 'frontx_verification_checklist')?.source === 'skills/ui-verification/verification-checklist.md' &&
      resources.find((r) => r.id === 'frontx_verify_walk')?.source === 'skills/ui-verification/scripts/verify-walk.mjs',
  };
}
