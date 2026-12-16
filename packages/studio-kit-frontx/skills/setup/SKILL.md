---
name: setup
description: "Applies when a person wants to see which templates are registered on this machine, register a source of templates, bring a registered source up to date, or remove a template or a source. Reaches the CLI only by running the frontx executable, presents registered templates in plain words, and states the one procedure for offering the kit's default source of templates."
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
carries `name`, `ref`, `source`, `description` (may be absent), `registeringSource`
(absent for a directly installed template) and `registeredAt`. Obtain the
registered templates only this way. Tell the person in plain words, presenting each
as the next section states. When none is registered, say so.

### How a registered template is presented

- Lead with the record's `description`.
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
frontx source refresh <identity> --json
```

`<address>` is the address the person gave, or the address read from the default
source data file when the default-source procedure is the caller. `<identity>` is
the address without its `@<ref>` segment. `frontx source list --json` shows the
registered sources (`name`, `ref`, `lastResolvedCommit`).

When either command exits non-zero, return the reason it reported, worded as it
reported it, invoke no further command for that source, and do not retry.

Read the refresh's `--json` record: `status` (`refreshed`, `unchanged` or
`failed`), `registered`, `skipped`, `leftAlone`, `leftSource` and `error`. For each
entry of `skipped` (each carries `name` and `reason`), tell the person in plain
words which template was kept - the one already registered, by what its description
says it is for - and which template was not added - the one the refresh skipped, by
what its description says it is for. The first one registered wins and the refresh
continues. Then tell the person which templates the refresh registered, presented
as above (read them again with `frontx list --json`).

## The default-source procedure

The kit carries one default source of templates as data. Read its address from
the `address` key of `sources/default-source.json` under the installed kit root,
the same installed kit root this document was read from. That file is the only
place the kit names a source: write no address anywhere else, and never into this
document. An organisation replaces that one file and every entry point follows.

This procedure is carried out when a request to create a project reaches the
inventory, and a skill that cites this document hands it the situation.

- **A project is requested and no templates are registered.** Ask the person one
  plain-language question: whether to add the default source of templates, saying
  that templates will be fetched from it. Only when the person answers yes, run
  Step 3 with the address read from the data file. When the person answers no, add
  nothing, fetch nothing and run no source command.
- **Templates are registered, none matches the request, and the default source is
  not among the registered sources.** Offer to add the default source in plain
  words, and add it, with its refresh, only when the person says yes. It is
  never added unasked.
- **Templates are registered, none matches the request, and the default source is
  registered.** Offer a refresh of it in plain words, and run
  `frontx source refresh <identity>` only when the person says yes. A refresh is
  never run automatically.

Whether the default source is registered is read from `frontx source list --json`
by comparing sources with the address's identity. When a source was added or
refreshed, the caller re-reads the registered templates.

## Removal, only on explicit request

Enter this section only when the person's own words ask to remove a template or a
source. Never propose, suggest or offer removal on your own, in any step, after any
failure or refusal, and in any other procedure of this document.

1. Say in plain words what will go. Name each template by what its description says
   it is for, never by identity or commit. For a source, name the templates it
   registered the same way, and say which of them stay and which go according to
   the person's request.
2. State that projects already created from the templates are unaffected.
3. Ask one confirmation question, once. When the person declines, remove nothing
   and invoke no command.
4. Run the command that matches the request:

```bash
frontx uninstall <identity>
frontx source remove <identity>
frontx source remove <identity> --with-templates
```

   `frontx uninstall <identity>` removes a template. `frontx source remove`
   removes a source and keeps the templates it registered; add `--with-templates`
   only when the person asked for those templates to go as well.
5. When the command exits non-zero, return the reason it reported, worded as it
   reported it, and do not retry.
6. Otherwise tell the person in plain words what was removed.

## Finish

Return what was done, in plain words.
