---
name: setup
description: "Applies when a person wants to see which templates are registered on this machine, register a source of templates, bring a registered source up to date, or remove a template or a source. Reaches the CLI only by running the frontx executable, presents registered templates in plain words, and states the one procedure for offering the default source of templates."
---

# Set Up Templates and Sources

A person asks which templates this machine holds, wants a source of templates
registered or brought up to date, or asks for a template or a source to be
removed. This capability serves those requests, and it is the one place the
default-source procedure below is stated.

Nothing in this document knows the name of any template. What is registered is
read from the CLI at the moment of use.

## Boundaries you must not cross

- **Drive the executable, never the package.** Every action happens by running
  `frontx`. Do not import `@gears-frontx/cli`, do not call into it, and do not
  read its inventory or source storage on disk. What it holds reaches you as the
  output of a command you ran, and by no other means.
- **Reproduce nothing the CLI owns.** Resolution, fetching, registration and
  removal belong to the CLI.
- **No correction loop.** When a command exits non-zero, relay the reason that
  command itself reported, worded as it reported it. Do not retry it, do not
  adjust its arguments and run it again, and invoke no further command for that
  source.

## Step 1 - Check the CLI and learn its version

```bash
frontx version
```

Carry the version into what you tell the person. When `frontx version` cannot
be run, say in plain words that the `frontx` command-line tool is not available
on this machine, and invoke no other `frontx` command.

## Step 2 - Tell the person which templates are registered

```bash
frontx list --json
```

The output is one JSON line, `{ "ok": true, "templates": [ ... ] }`. Each record
carries `name`, `ref`, `source`, `description` (may be absent), `manifestUnreadable`
(present only when the template's stored manifest cannot be read),
`registeringSource` (absent for a directly installed template) and `registeredAt`.
A record's `name` is its template identity. Obtain the registered templates only
this way. Tell the person in plain words, presenting each as the next section
states. When none is registered, say so.

### How a registered template is presented

- Lead with the record's `description`.
- A record with no `description` is presented by its `name` in place of the
  description, saying that it declares no description, so it cannot be chosen from
  a stated intent.
- A record carrying `manifestUnreadable` is presented by its `name` in place of the
  description, saying that its stored manifest cannot be read and that reinstalling
  it fixes that.
- Follow it with `fetched on <date> from <source>`: the date is taken from
  `registeredAt` and the source from `registeringSource`. A directly installed
  record carries no `registeringSource`; its source is the address the record itself
  carries in `source`.
- Always state a revision, labelled `revision`, taken from the record's `ref`:
  its first seven characters when `ref` is a full 40-character commit id, otherwise
  `ref` as it is.

## Step 3 - Register and refresh a source

When the person asks to register a source of templates, or the default-source
procedure below calls for it, run:

```bash
frontx source add <address>
frontx source refresh <source identity> --json
```

`<address>` is the address the person gave, or the address read from the default
source data file when the default-source procedure is the caller. `<source identity>`
is the source identity: the address without its `@<ref>` segment, the argument
`frontx source refresh` takes. `frontx source list --json` shows the registered
sources (`name`, `ref`, `lastResolvedCommit`); a record's `name` is its source
identity.

When either command exits non-zero, return the reason it reported, worded as it
reported it, invoke no further command for that source, and do not retry. For
`frontx source refresh`, the reason is the `error` of each record of its `--json`
output whose `status` is `failed`, or the message it reported when it printed no
record; for `frontx source add`, it is the message the command reported.

Read the refresh's `--json` output: an array with one record per refreshed source,
each carrying `name`, `ref`, `status` (`refreshed`, `unchanged` or `failed`),
`registered`, `skipped`, `leftAlone`, `leftSource` and, when it failed, `error`.
For each entry of a record's `skipped` (each carries `address` and `reason`, and
may carry `name`, `description` and `heldFrom`), tell the person in plain words
which template was not added and why:

- Say what the skipped template is for from the record's `description`. When
  `description` is absent, name the template by the record's `name`, or by its
  `address` when `name` is absent too, and say that it declares no description or
  could not be read.
- When `heldFrom` is present, the template identity is already installed from
  another address: say that the one already installed was kept, describing it as
  above from its own `frontx list --json` record, the one whose `name` equals the
  skipped record's `name`, and relay the remedy the record's `reason` states, worded
  as the CLI worded it, suggesting no other. The first one registered wins and the
  refresh continues. Uninstall nothing on your own: the removal section below
  applies only when the person's own words then ask for it.
- When `heldFrom` is absent, there is no kept template, so claim none: relay the
  record's `reason` as the CLI worded it, and assume nothing about why the template
  was not added.

For each identity in a record's `leftAlone`, tell the person in plain words that
this template was installed directly and was left as it is. For each identity in a
record's `leftSource`, tell the person that the source no longer publishes it and
that it was kept. Present those templates as above, from their own
`frontx list --json` records.

When a record's `registered` and `skipped` are both empty and `frontx list --json`
shows no template registered after the refresh, tell the person that the source
published no templates at that ref.

Then tell the person which templates the refresh registered, presented as above
(read them again with `frontx list --json`).

## The default-source procedure

The AI tooling content carries one default source of templates as data. Read its
address from the `address` key of `.frontx/base/sources/default-source.json`, the
same `.frontx/base/` directory this document was read from. That file is the only
place the content names a source: write no address anywhere else, and never into this
document. An organisation replaces that one file and every entry point follows.

This procedure is carried out when a request to create a project reaches the
inventory, and a skill that cites this document hands it the situation.

- **A project is requested and no templates are registered.** Ask the person one
  plain-language question: whether to add the default source of templates, saying
  that templates will be fetched from it. Only when the person answers yes, run
  Step 3 with the address read from the data file. When the person answers no, add
  nothing, fetch nothing and run no source command. This holds whether or not a
  source with the default source's identity is already registered:
  `frontx source add` then reports the source already registered at that ref, or
  that its ref changed, and in either case the refresh that follows registers the
  templates it finds missing.
- **Templates are registered, none matches the request, and the default source is
  not among the registered sources.** Offer to add the default source in plain
  words, and add it, with its refresh, only when the person says yes. It is
  never added unasked.
- **Templates are registered, none matches the request, and the default source is
  registered.** Offer a refresh of it in plain words, and run
  `frontx source refresh <source identity> --json` only when the person says yes,
  reading its output as Step 3 states. A refresh is never run automatically.

The default source is registered when a `frontx source list --json` record's
`name` equals the source identity of the address in the data file and its `ref`
equals that address's ref. A record with that `name` and a different `ref` is not
the default source as the data file states it: treat the default source as not
registered, so the cases that offer to add it apply, and on the person's yes
`frontx source add` with the data-file address repoints the registered source to
that ref before the refresh. When a source was added or refreshed, the caller
re-reads the registered templates.

## Removal, only on explicit request

Enter this section only when the person's own words ask to remove a template or a
source. Never propose, suggest or offer removal on your own, in any step, after any
failure or refusal, and in any other procedure of this document. Relaying the remedy
that a skipped record's `reason` states, worded as the CLI worded it, is not a
proposal of removal by this document: it runs no removal command until the
person's own words ask for it.

1. Say in plain words what will go. Name each template by what its description says
   it is for, never by identity or commit. A template with no readable description
   is named by its template identity, saying that it has no description. For a
   source, name the templates it registered the same way, and say which of them
   stay and which go according to the person's request.
2. State that projects already created from the templates are unaffected.
3. Ask one confirmation question, once. When the person declines, remove nothing
   and invoke no command.
4. Run the command that matches the request:

```bash
frontx uninstall <template identity>
frontx source remove <source identity>
frontx source remove <source identity> --with-templates
```

   `frontx uninstall <template identity>` removes a template. `frontx source remove`
   removes a source and keeps the templates it registered; add `--with-templates`
   only when the person asked for those templates to go as well. The template
   identity is the `name` of the template's `frontx list --json` record (Step 2); the
   source identity is the `name` of the source's `frontx source list --json` record
   (Step 3).
5. When the command exits non-zero, return the reason it reported, worded as it
   reported it, and do not retry.
6. Otherwise tell the person in plain words what was removed.

## Finish

Return what was done, in plain words.
