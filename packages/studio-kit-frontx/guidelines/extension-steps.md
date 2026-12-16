# Steps an Applied Bundle Declares to Run Before a Unit Is Realized

This is the one place the staged-step rule is stated. The routing section of the top-level
document and the project-scaffolding skill each cite it and hold no copy of it.

An applied template's bundle may declare a step that runs before the base realizes a
unit: a `skills` or `workflows` entry of an applied bundle's `extension.json` carrying
`"stage": "before-build"`. Only an entry that passes the per-entry checks below and
survives the collision rule counts. The surviving steps run in the order their
templates' records stand in `<targetDir>/.frontx/provenance.json` and within one bundle
in the order its `extension.json` declares them. All declared steps finish before any
unit is realized. The base reads bundles and provenance from the target project
directory the request concerns (`<targetDir>/.frontx/ai/<template-identity>/` and
`<targetDir>/.frontx/provenance.json`), not from the working directory, so a bundle
applied earlier in the same session counts; the in-session read judges each entry as the
extension scan does. A staged entry counts only when its `category` is `skills` or
`workflows`, its `path` is bundle-relative and starts with its slot directory followed
by `/` (`skills/` or `workflows/`), with no leading `/`, drive prefix, backslash, `:`,
NUL, no empty, `.` or `..` segment and no segment ending in `.` or a space, its `stage`
is exactly the string `before-build`, and its content is on disk in its slot's shape (a
`skills` entry is a directory holding `SKILL.md`, a `workflows` entry a single Markdown
file); an entry with any other `stage` value, or with a `stage` in another slot, is
malformed and is not run at all, staged or not. When entries of several applied bundles
share category and id, one survives: the entry of the bundle whose template identity
sorts last in UTF-16 code-unit order, the order of a plain JavaScript string comparison
(uppercase before lowercase, `-` before `_`), the same one the extension scan leaves;
the others do not run even when they carry the stage, and if the surviving entry
has no stage, no before-build step runs for that category and id, even when a losing
entry carries the stage. A request for a prerequisite to realizing a unit follows
that unit's route only within the scope of the person's request; delegate to declared
steps within that scope, and do not realize the unit unless the person's request also
calls for realization. If the requested prerequisite remains unmet, explain the
limitation and ask how to proceed without realizing the unit. The base states nothing
about when a step applies, what it shows, or how it ends: that is the step's own
content, and what kind of unit it precedes is decided there. If no step is declared,
the base realizes the units as before, unless the request itself asked for a
prerequisite that remains unmet, in which case the prerequisite rule applies and no
unit is realized, and the absence is reported neither as a missing capability nor as
an unmatched request. A step may end the turn. When one does, the base builds nothing
else in that turn, and the turn's earlier writes stay as written. Whether a reply
continues the waiting work is determined by that step's own content. A reply that
continues the waiting work returns to the step's own content, which recovers its own
state from where it wrote it in the project; the base holds no copy of that state and
no knowledge of the step's policy, and every other request is routed independently.
The base keeps no progress record of its own. On each turn that continues the work it
reads the applied bundles and provenance again, lists the declared steps in the same
order, and hands control to each in turn; a step's own content answers from its own
record in the project whether it has already finished, and a finished step returns
control at once, with the result it returned before, without running again. When
every declared step has returned control, realization starts or continues with the
units of the request that is being continued. What enters the intent stated for a
unit from a step is only the result the step explicitly returns to the base when it
hands control back, subject to the person's request.
