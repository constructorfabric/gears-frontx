---
name: project-scaffolding
description: "Applies when a developer wants a FrontX project built from what they say they want, rather than from a reference they already hold - for example a console with a stated number of screens - and equally when they want one more unit added to a project that already holds applied templates. Matches the stated intent against what the locally installed inventory declares about itself, drives the frontx executable to apply the chosen set, and then realizes each unit the intent names inside the applied ground."
---

# Create a FrontX Project from a Stated Intent

The developer says what they want built. This capability delivers a project that
holds it.

Nothing in this document knows the name of any template. Everything it chooses
among is read from the inventory installed on this machine, at the moment of
use, through the `frontx` executable. A conforming template installed after this
document shipped becomes selectable immediately, with no change here.

## Boundaries you must not cross

- **Drive the executable, never the package.** Every application of a template
  happens by running `frontx`. Do not import `@gears-frontx/cli`, do not call
  into it, and do not read its inventory storage on disk. What the inventory
  holds reaches you as the output of a command you ran, and by no other means.
- **Reproduce nothing the CLI owns.** Resolution, assembly, the pre-flight
  conflict check and provenance writing belong to the CLI. Do not re-implement
  them, pre-empt them, or work around a refusal any of them issue.
- **Write no project file yourself while applying.** Until the applications are
  finished, every file under the target directory is one the CLI wrote.
- **Modify code only as guided by an applied template.** Every change to the
  project is made by following the covering extension skill of ground an applied
  template owns (Step 7). Nothing is written free-form into the project, and no
  applied template's content is modified as part of applying it.
- **No correction loop.** When a command exits non-zero, stop there. Relay the
  reason that command itself reported, unreinterpreted. Do not retry it, do not
  adjust the arguments and run it again, and do not run the next command.
- **Refuse rather than guess.** When you cannot tell what to apply, say so and
  write nothing. A project the developer did not ask for is worse than no
  project.

## Step 1 - Read the selectable set

```bash
frontx list --json
```

One JSON line: `{ "ok": true, "templates": [ ... ] }`. Each record carries

- `name` - the template's identity, and **the argument the apply commands take**;
- `ref` - the reference the entry is pinned at, taken from the source-spec's
  `@ref` segment. The plan shows it as the labelled revision, so the developer
  sees which pinned reference will be applied. It is **not** the manifest's `version` field: the
  two need not agree in form or value, so do not present it as the version and
  do not derive one from the other;
- `source` - the address it was resolved from;
- `description` - the template's own statement of what it establishes and what
  it contributes. **The key is absent when the template declares none**;
- `manifestUnreadable` - present, and only ever `true`, when the entry's stored
  manifest no longer satisfies the manifest contract, so no description could be
  read from it. The listing reports the rest of the inventory rather than failing
  over one bad record, and marks the bad one this way. **Neither entry is
  selectable, but they are not the same problem and must not be reported as the
  same one**: a template that declares none is working as intended and simply
  cannot be chosen from an intent, whereas an unreadable manifest is a broken
  installation the developer can fix by reinstalling that template.

This command is the only source for the selectable set. Do not consult any
remote registry, any list built into this document, or the CLI's storage.

When you tell the developer about a registered template, present it as the setup
document states it (`frontx_setup`, section "How a registered template is
presented"): the description first, then where and when it was fetched, then the
labelled revision.

## Step 2 - Read what the target directory already holds

Read `<targetDir>/.frontx/provenance.json`. It is a JSON array, one record per
already-applied template, each carrying `templateIdentity`,
`scaffoldedFromVersion`, `sourceSpec` and `occupiedOwnershipBoundary`.

Absent or unreadable file means the directory holds no applied template. A
directory that already holds records gets no seed - only further templates added.

**Absent provenance is not by itself a licence to seed.** Seeding writes a whole
repository and the CLI refuses it against a target that already holds content, so
also check what the path holds. Use exactly the CLI's own rule, so your plan and
its answer cannot disagree:

- **does not exist**, **exists and is empty**, or **holds only** the closed set
  `.git`, `.DS_Store`, `Thumbs.db` - the plan begins with a seed. A freshly
  initialized repository holds exactly `.git` and is seedable; treating it as
  populated would refuse the most common way to start.
- **exists and is not a directory** - a regular file at the target path. Neither
  seed nor add can use it. Report it and stop; do not offer add.
- **holds any other entry, with no provenance** - this is someone's existing
  work, not a project this flow started. Do not plan a seed against it. Report
  what was found and put the choice to the developer: a fresh directory to seed
  into, or `frontx add` applied to the directory as it stands - saying, when you
  offer add, that it writes only the ground the template declares and refuses,
  naming the paths, if any of that ground already holds content, so the existing
  work is either left alone or reported, never overwritten.
  **Wait for their answer before running anything**; the choice of what happens
  to their existing work is theirs, and a refusal you could have put to them
  first reads as the flow having tried and failed.
  Planning the seed anyway only earns the CLI's refusal one step later, after you
  have already shown a plan that could not run.

## Step 3 - Select what to apply

Work from the intent, the records from step 1, and the identities from step 2.

1. **Nothing installed.** If `templates` is empty, refuse: selection has nothing
   to choose from. Tell the developer so, naming `frontx install <source-spec>` as
   the direct way to install a template, and hand over as the section "When
   selection finds nothing installed or nothing matched" below states. Run no
   command that writes files.
2. **Partition by declared description.** Only records carrying a `description`
   are candidates. Set the rest aside, keeping the two causes apart - you will
   report them, and they call for different actions:
   - carries neither key: the template declares no description. It offers nothing
     to match an intent against and stays reachable by its exact reference
     through the direct CLI path.
   - carries `manifestUnreadable`: the template's stored manifest is broken.
     Report it as such and name reinstalling it as the fix. Do not report it as
     declaring no description - that sends the developer looking for a
     better-described template instead of repairing the one they have.
3. **No candidates.** If no record declares a description, refuse: nothing
   matched. List every installed template with the reason it was skipped, using
   each entry's own cause from step 2. Write nothing.
4. **Match.** Compare the intent against each candidate's `description`, reading
   it as the template's own statement of what it establishes and contributes.
   Special-case no identity, no namespace, no naming pattern - the description is
   the whole basis, and a name that looks promising is not evidence.
5. **No match.** If no candidate's description answers any part of the intent,
   refuse: nothing matched. Name the candidates you considered and those skipped,
   each with its own reason from step 2. Choose no nearest match, and write
   nothing.
6. **The seed.** If step 2 found no applied template, the seed is the single
   candidate whose description matches the project-establishing part of the
   intent - the part that says what kind of project this is.
7. **Nothing establishes the project.** If step 2 found no applied template and
   no candidate's description matches the project-establishing part - even though
   some candidate matches a supplemental part - refuse. Name the supplemental
   candidates that matched, and say that none of them claims to establish a
   project: a plan built from them carries no seed and lays no ground, and a
   supplemental template contributes *to* a project, so there would be nothing
   for it to contribute to. That is the whole reason - do not claim the CLI would
   refuse such a directory, because it would not. Ask the developer to install a
   template that establishes a project, or to restate the intent. Write nothing.
8. **A tie is a question, not a coin flip.** If two or more candidates match the
   project-establishing part indistinguishably, refuse: a choice is required.
   Name each tied candidate with its declared description and ask the developer
   to choose. Guessing here writes a project they did not ask for.
9. **Further templates.** For each remaining part of the intent, select at most
   one candidate whose description matches it, skipping any candidate already in
   the plan. **A template contributes to a project once.** A part of the intent
   that repeats a unit inside ground the plan already covers adds no second
   application - see Step 7 (Realize the units the intent names) below.
   **A part that names a unit is matched here like every other part.** Do not set
   a unit aside as per-unit work before you have offered it to the inventory:
   whether a unit has a template of its own is a fact of what is installed, not
   of how small the unit sounds, and a family that publishes one template per
   unit reads no differently here from one that publishes a single template
   covering many. Where a distinct candidate's description claims the unit,
   selecting it is the answer - one more `frontx add`, not a skill run later -
   because a template of its own is what gives that unit its own declared
   boundary, its own version line and its own upgrade cadence.
   **Write down what you selected each part for.** Step 11 excludes exactly those
   parts, so you need the pairing of part to selected identity, not just the list
   of identities.
   **A tie here refuses exactly as an establishing tie does**: if two or more
   candidates match one supplemental part indistinguishably, refuse with a choice
   required, naming that part of the intent and each tied candidate with its
   description. This is not a lesser decision - the identity you pick is the one
   the project carries in its provenance from then on.
10. **Drop what is already applied.** Remove from the plan every identity Step 2
   (Read what the target directory already holds) recorded, and record it as already applied. Re-applying an identity
   re-claims ground it already occupies, and the CLI's conflict check refuses the
   whole operation rather than part of it.
   **Keep it in step 9's record all the same.** Dropping an identity from the
   plan does not unmake the selection: the identity is already applied, so the
   part of the intent you selected it for is already delivered. Step 11 reads
   step 9's pairing, not the plan, precisely so a dropped identity does not let
   its unit come back as per-unit work.
11. **Separate the per-unit work from the residual.** Take every part of the
    intent that names a unit living inside a selected or already-applied
    template's own ground, **and that step 9 selected no identity for**. Those
    are the per-unit work, recorded once per unit and attributed to the template
    that owns that ground. It is **not** residual - Step 7 (Realize the units the
    intent names) realizes it.
    **A unit an application delivers is never also per-unit work.** If step 9
    selected a distinct template for that unit, the unit is delivered by applying
    it, and recording it here as well would plan the same unit twice - once as
    ground to apply, once as work to improvise into ground. This holds whether
    that identity is still in the plan or step 10 dropped it as already applied,
    which is why the test is step 9's record and not the plan. Per-unit work is
    what selection left over: the units the installed inventory offers no
    template of their own for.
    Only what no template's description covers and no template's ground contains
    is residual.

### When selection finds nothing installed or nothing matched

Two refusals hand over: nothing installed (item 1) and nothing matched (items 3
and 5). Carry out the default-source procedure with the developer's answer. It is
stated once, in the setup document (`frontx_setup`, section "The default-source
procedure"), and this document does not restate its cases.

- When the procedure added or refreshed a source, read the registered templates
  again (Step 1) and select again from what that left.
- When it added nothing and refreshed nothing, return the refusal and its reason
  to the developer, with no command that writes files invoked other than the
  source commands the procedure ran on the developer's yes.

Every other refusal - nothing establishes the project, a choice is required - is
returned as it stands, with no handover.

## Step 4 - Present the plan before writing anything

Show the developer, and do not proceed past a refusal:

- the template to seed with;
- each further template to add, in order;
- each template dropped as already applied;
- the units to be realized inside the applied ground, and which template owns
  the ground each falls in;
- the residual intent nothing covers.

Say it in plain words. Present each registered template as the setup document
states it (`frontx_setup`, section "How a registered template is presented"), so
its pinned reference appears as the labelled seven-character revision. The
identity is what the apply commands take; the revision is reported in the plan and
never passed to a command as its argument.

## Step 5 - Apply, through the executable only

If the plan carries a seed:

```bash
frontx seed <identity> <targetDir>
```

Then, for each further template in plan order:

```bash
frontx add <identity> <targetDir>
```

`<identity>` is the record's `name` from step 1 - the identity the template's own
manifest declares - not its `ref` and not its `source`.

If any of these exits non-zero: stop at that command. Relay its reported reason
unreinterpreted, name the templates applied before it, and run no further
command. Do not retry.

## Step 6 - Report the applied set from provenance

Read `<targetDir>/.frontx/provenance.json` again and report one entry per record:
the identity, the version it was applied from, and its source address. This
record set is the authority on what was applied - report it, rather than
restating what the plan intended.

If the file is absent or unreadable after a command reported success, say the
applied set could not be confirmed and name the target directory. Do not present
an applied set you did not read.

**Then stop. Do not continue to Step 7.** Realizing units needs two things this
failure denies you: which templates are applied, and their bundles to read. With
the applied set unconfirmed both are guesses, and a unit created into ground that
may not be there is worse than a unit not created. Report what you know, point at
the target directory so the developer can establish its state, and end there.

## Step 7 - Realize the units the intent names

The plan stops short of the intent until this step runs. An intent naming two
screens is not delivered by a project with the ground for screens and no screens
in it.

Each applied template materialized its own AI-extension bundle into the project
under `.frontx/ai/<template-identity>/`. **Read those bundles from disk now** -
they are already there, written by the apply you just ran. Find each template's
bundle by its identity-scoped path and each capability inside it by the role its
bundle declares. The skills they contribute are what add a unit to that
template's ground; they, not this document, know how.

Do not wait for the framework's extension host to activate them. That activation
pass runs on the framework's *next* invocation and makes the same capabilities
available as activated resources from then on - it has not run in this session,
and the flow does not need it to have run. What you need is on disk.
The read applies the per-entry checks and the collision winner the staged-step
guideline states (`guidelines/extension-steps.md`); entries they exclude are not
read.

**Realize the units one after another, here.** Finish each unit before starting
the next, and hand none of them to a background agent to work alongside the
others. Each unit settles conventions the next one follows, and those conventions
are in this session; a background agent holds none of them and derives them again
from the bundles per unit, arriving at its own answers for questions the previous
unit already closed.

**A unit is finished only when the checks its covering skill declares have run
green on it**, run here, before the next unit is started. Authoring every unit
first and validating once at the end collects each unit's simple errors into a
single block to debug together, when a per-unit check would have named them one
unit at a time, as each unit was written.

**Every ecosystem symbol has an address, so grep the address rather than hunt
for the symbol.** The types and symbols of every `@gears-frontx` package the
project depends on are shipped as declarations under
`<project>/node_modules/@gears-frontx/<package>/dist/`. Grep there first for any
`@gears-frontx` name whose declaration a unit needs; either that directory
carries it or the project does not have it, and the second answer is as usable
as the first. A filesystem-wide search issued from outside the project tree is a
defect, not a search strategy: a run that reached for `find / -iname` was hunting
a type that sat in `node_modules/@gears-frontx/api/dist/` the whole time.

**Before the first unit of this request is built, hand the build to every step an
applied bundle declares for that point.** The rule for those steps is stated once,
in the staged-step guideline (`guidelines/extension-steps.md`); follow it there. It
says which entries count, the order the surviving steps run in, that all declared
steps finish before the first unit is realized, what happens when a step ends its
turn, and what applies when a prerequisite remains unmet. This document holds no
copy of it.

Code is modified here only as guided by an applied template: every unit is
realized by following the covering extension skill of ground an applied template
owns, and nothing is written free-form into the project.

For each unit from step 3.11, in plan order:

1. **Find the covering skill.** Look in the bundle of the template that owns the
   unit's ground for a skill whose declared role is adding a unit of that kind.
   This is the authoritative answer to which template owns the unit - the plan's
   attribution was provisional (Step 3.11), drawn from what descriptions say, and
   is corrected here by what the bundles actually carry.
2. **No covering skill?** Record the unit as residual work, naming the ground it
   falls in, write nothing into that ground, and move to the next unit. A
   template that declares no way to add a unit to its ground is not one to
   improvise into.
3. **Follow that skill, once, for this unit.** Do exactly what it instructs, in
   its order. Touch no ground it does not itself claim. It owns the conventions -
   naming, identifiers, registration, generated artifacts - and you follow them
   rather than inventing parallel ones.
4. **Put the stated content in.** The unit must end up carrying what the
   developer's intent states for *this* unit. How content enters a unit is the
   covering skill's business - follow whatever it says about where a unit's
   content lives and how it is edited; do not assume a shape it did not describe.
   What this document contributes is only the content itself, which nothing but
   the stated intent can supply. A screen the developer described as showing
   something must show that thing: a unit created but left as the scaffold shipped
   it means the unit exists and the intent was not realized.
5. **A failure stops the flow.** If realizing a unit fails, relay the failure's
   own reported reason unreinterpreted, name the applied templates and the units
   realized before it, and realize no further unit. No correction retry.

Then run the verification the covering skills declare for what they created,
exactly as they declare it - this document does not know which checks a given
template names, and must not substitute its own. Hand back a project that builds
and runs, not one that was merely written. When that verification runs across
every workspace in one command, capture it under Step 8's rule for aggregate
runs: whatever the report will quote has to be visible in the output this run
kept.

**When a declared check is performed in a browser, the browser walk is conducted
through the verification entry point** (`skills/ui-verification/SKILL.md`, the
`frontx_ui_verification` resource), which states how the browser is driven and
what the run has to report. Which checks exist stays the covering skill's to say;
without such a declared check no browser walk happens, because the base kit
assumes no user interface of an applied template. What the walk wrote is reported
under Step 8, and a walk that fails is a declared verification that failed, handled
as the next paragraph states.

**If a declared verification fails**, stop there. Report the project as applied
and realized but **not verified**, relay that verification's own output
unreinterpreted, and name the units it covered. Do not report scaffolding
complete, and do not attempt a correction retry - the same rule that governs a
non-zero command exit governs this. A failing type-check or lint is the whole
difference between a project that was written and one that works, so reporting
success over it would hand back the one problem this step exists to catch.

## Step 8 - Report

**The completion test for this step is a file on disk.** Where step 7 performed a
browser verification, this step is not complete until
`<targetDir>/.frontx/verification-coverage.md` exists at that path and holds the
coverage table. Check for it, by reading that path, before the report is
composed. A table written into the report, a table shown in the conversation, or
a table the driver printed and nobody kept is not that file and does not stand in
for it: the developer keeps the project, not the transcript, and the coverage
record has to still be there tomorrow. One run published a complete-looking
coverage table and wrote nothing to disk, and its verification ended when the
conversation scrolled. A report composed over an absent coverage file states that
the file is absent and reports the verification as not complete.

Report, in this order:

- the applied set, as read from provenance in step 6;
- the units realized, and what each carries;
- the coverage table any browser verification in step 7 wrote, **reproduced in
  full inside the report**, row for row and column for column, followed by the
  path of the file it was reproduced from. **Fenced or as rendered markdown, both
  satisfy this**: what is required is the faithful reproduction of every row, not
  the fencing around it. A link, a file name, a row count or a sentence
  summarizing what the table says is still not acceptable in its place: the
  reader is being told what was verified, and a pointer tells them where to go
  look instead;
- the outcome of step 7's address sub-step, one line per realized point: the
  declared destination it was deep-linked at, what mounted there, and the
  pathname read back after the click that reached the next one. A report silent
  on addressing reads as a surface nobody exercised, because that is what it is -
  and where the project declares no addresses, or no control to click between its
  points, the line says so and names that declaration;
- **the per-category status walk of the verification checklist**, written out
  below, and the verdict line the walk decides;
- **the attempt record**: how many verification attempts this run made, and one
  line per attempt naming what failed and why. A single clean attempt is written
  as one line saying so;
- the residual work, stated to the developer in plain language: only the intent
  that no applied template's ground contains and no activated skill covers, each
  item naming what was not done and why, followed by a next step offered for it.
  This work is not written by this document's flow and no applied template's
  content is modified to deliver it; the developer chooses the next step.

**A FAIL on any CRITICAL item decides the verdict line, and no wording gets
around it.** The report carries a verdict line, and where any CRITICAL item of
the checklist is FAIL, that line says the verification did not pass. There is no
form of words that converts it into something else. Restating it as "hygiene
gaps", as "minor findings", as "notes for follow-up", or closing the report with
"residual: none" over a standing CRITICAL FAIL is not a summary of the run - it
is the report stating something the run established the opposite of, which is the
one thing the checklist exists to stop. The checklist records that as a VER-NO
violation in its own right, on top of whatever the original FAIL was. A run that
walked the categories honestly and then softened the verdict has failed the
verification twice.

**Every attempt is disclosed, and a retry is only legal disclosed.** Verification
attempts fail for reasons that have nothing to do with the project: a driver that
could not reach the host, a browser that hung, a dev server that had not finished
starting. Retrying those is right. What is not permitted is a report shaped like
the last attempt was the only one. Name the attempt count, and for each failed
attempt name what failed and the reason it reported, before the report shows what
the successful attempt captured. **An undisclosed retry invalidates the whole
report** under VER-REPORT, however sound the final attempt was, because a reader
cannot tell a first-time pass from a fourth-time pass and the difference is
exactly what tells them how much to trust the environment. A retry meant to make
a *failing declared verification* pass is a different thing and is forbidden
outright under the no-correction-loop rule; disclosure does not make that one
legal.

**Walk every category of the checklist, one line each.** The file beside the verification entry point
partitions the browser walk into categories with stable ids, and the
report states each one's outcome in the form that file's Reporting section fixes:

```text
<ID>: PASS | FAIL (<what the run did not establish>) | N/A (<why out of reach>)
Verdict: the verification passed | the verification did not pass (<the CRITICAL items that failed>)
```

Take the categories in the order the checklist lists them and leave none out.
The verdict line follows the walk and is decided by it, not written before it.
**An unmentioned category is a failure of the report, not of the run** - the run
may well have satisfied it, and a report that does not say so has not established
that it did. A blanket sentence covering several categories at once is not a walk:
each id gets its own line, and a PASS is claimed only where this report carries
the evidence that category's items ask for. `N/A` is available only for the
categories the checklist's own Applicability section admits it for, with the
reason; a category the run skipped is a FAIL. **A PASS is also claimed only
against items this run read**, under the full-read rule in the verification entry point: a category
whose items were never read cannot have been checked, whatever the walk asserts
about it.

Prose alone did not carry this. Two runs re-derived facts that were sitting in
this document, already read, because nothing made them account for each one by
name. Walking a fixed list of ids is what makes an omission visible - to the run
writing the report, and to the developer reading it.

**Publish only numbers a command printed.** Test counts, lint counts, file
counts: find the summary line the command printed, read the figure off that line,
and name the command it came from. Do not recall a figure from earlier in the
session, and do not carry one over from an earlier run. **Before any figure is
written down, point at the captured output line that carries it verbatim** - a
figure no captured line carries is not a figure this run measured.

**When no command printed a grand total, the report carries no grand total.** An
aggregate run that prints one summary line per workspace has printed
per-workspace figures and nothing else. Publish those lines as they stand, every
one of them, and publish no number standing for the repository as a whole. A
per-unit run is the same: publish the two per-unit lines and stop there. The
words `N tests total` may appear only beside the output line that itself contains
`N`.

**Adding the summary lines up yourself is the failure this rule exists to stop.**
Two consecutive runs teed the aggregate run correctly, grepped every workspace
summary line correctly, then summed those lines themselves and shipped a
repository-wide total no command had printed - the second reported 693 tests
total where the captured lines summed to 737. Arithmetic performed over captured
lines yields a number the run never observed, and a total the report never read
off a command's own output is a total the report invented.

**Capture the aggregate run whole, so that rule has something to read.** The run
whose figures the report quotes - the one covering every workspace at once - is
captured without truncation that can hide a workspace's summary. Do not pipe it
through `tail` or `head`: each cuts from one end, and the workspaces printed at
the other end disappear with their summary lines, which is exactly how a run
reported four of its nine figures off an earlier failed run and never observed a
ninth workspace at all. When the output has to be reduced, filter **for** the
summary lines instead of slicing the stream, and keep the whole log beside it:

```bash
<declared test command> 2>&1 | tee <targetDir>/.frontx/test-run.log \
  | grep -E '<the per-workspace result line pattern>'
```

Then, reading figures off that capture:

- **Take every total from the last fully green run and from no other.** A figure
  read off a run that failed, or off a run that predates the fix, is not this
  project's result, however unchanged that workspace looks. A green run replaces
  the earlier output entirely; it does not top it up.
- **Report no figure whose workspace summary was never observed in captured
  output.** Do not infer it from the workspaces around it and do not drop the
  workspace silently. Name it, say its result was not captured, and re-run to
  capture it.

**Every figure in the report postdates the last source edit.** A gate's numbers
describe the tree as it stood when that gate ran, so a source file changed
afterwards voids them - all of them, not only the ones covering the file that
changed. When it happens, re-run the unit legs and then the aggregate gates, and
report from that run alone. One run edited a unit's source after its final aggregate
gates, re-ran only that one unit's own checks, and published root-level numbers
that predated the source they were presented as measuring: the numbers were
real, and they were not this project's.

## Worked shape

A developer asks for a console with two screens and says what each shows.

- Step 3 selects one template whose description says it establishes a runnable
  application, and one whose description says it contributes the ground that
  isolated UI units live in. That is two applications.
- The two screens are **not** two more applications. They are two units inside
  the second template's ground, recorded as two pieces of per-unit work against
  its single application.
- Step 5 seeds with the first and adds the second. Step 7 runs that second
  template's own activated unit-adding skill twice, once per screen, and puts
  each screen's stated content into the unit it created.
- What comes back is a project with both screens in it, built and running.
