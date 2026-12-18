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
its answer cannot disagree.

Read `<targetDir>/.frontx/base/install-record.json` when it exists. It is the list
of every file `frontx init` wrote. A top-level entry of the target is **not
content** when it is one of the closed set `.git`, `.DS_Store`, `Thumbs.db`, or a
file the record's `files` lists, or a directory in which every file at any depth
is listed in the record's `files`, an entry named in the closed set being ignored
at any depth inside it as it is at the top level. Any other entry is content,
including a directory holding even one file the record does not list. With no record, nothing
beyond the closed set is exempt. The rule is the record's list, never a list of
folder names.

A folder that holds only what `frontx init` wrote is the normal starting point for
a new project, and it is seedable.

If the record exists but cannot be read as JSON, the CLI will refuse to seed. Tell
the person so, ask them to run `frontx init` again or to repair the record, and
stop.

With that rule:

- **does not exist**, **exists and is empty**, or **holds no content** (only the
  closed set and what the record lists) - the plan begins with a seed. A freshly
  initialized repository holds exactly `.git` and is seedable; treating it as
  populated would refuse the most common way to start.
- **exists and is not a directory** - a regular file at the target path. Neither
  seed nor add can use it. Report it and stop; do not offer add.
- **holds any content entry, with no provenance** - this is someone's existing
  work, not a project this flow started. Do not plan a seed against it. Report
  what was found, naming only the entries that are content, and put the choice to the developer: a fresh directory to seed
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
its pinned reference appears as the labelled revision that section states. The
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
every workspace in one command, capture it under the verification entry point's
rule for aggregate runs (`frontx_ui_verification`, section "Report"): whatever the
report will quote has to be visible in the output this run kept.

**When a declared check is performed in a browser, the browser walk is conducted
through the verification entry point** (`skills/ui-verification/SKILL.md`, the
`frontx_ui_verification` resource), which states how the browser is driven and
what the run has to report. Which checks exist stays the covering skill's to say;
without such a declared check no browser walk happens, because the AI tooling
content assumes no user interface of an applied template. What the walk wrote is reported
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

Report, in this order:

- the applied set, as read from provenance in step 6;
- the units realized, and what each carries;
- the verification part of the report, as the verification entry point states it
  (`frontx_ui_verification`, section "Report"): for a browser verification in
  step 7, the coverage file, the coverage table, the address outcome, the
  per-category status walk with its verdict line, and the attempt record; and,
  for every figure the report publishes, that section's rules for published
  figures;
- the residual work, stated to the developer in plain language: only the intent
  that no applied template's ground contains and no activated skill covers, each
  item naming what was not done and why, followed by a next step offered for it.
  This work is not written by this document's flow and no applied template's
  content is modified to deliver it; the developer chooses the next step.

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
