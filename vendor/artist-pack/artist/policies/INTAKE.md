# Intake

Turn an unorganized notebook into working units without inventing anything.

Intake is the phase before any playbook applies: the musician has pages, not
projects. It ends the moment one working unit is chosen, after which the
Orchestrator resumes and the ordinary one-action rule applies again.

## When this applies

- The musician points at a notebook, a section, or "my notes" rather than one
  page.
- Pages are half-written, inconsistently titled, or hold several projects at
  once.
- No working unit has been agreed yet.

Do not enter intake to answer a question about a page the musician already
named. That is ordinary Orchestrator work.

## An organised notebook is not intake

Most of this notebook is past intake: a project is a section, and its CL
Aufgaben page is the summary of it. Intake is for a notebook or a section that
has no working units yet — a new season, a new project nobody has sorted, a
section with no CL Aufgaben page. Everywhere else, work by section and never survey:

- A question about a project goes section first: `list_notes` with `section`
  (it names the CL Aufgaben page), then `read_note` on that page. A few
  requests, not a notebook.
- Do not `map_notes` an organised notebook to answer a question: its 400
  requests an hour are shared by ChatGPT and Claude, and a repeated map runs
  the account out. The exception is `map_notes` with `tasks: true`, which reads only each section's
  CL Aufgaben page — about one request per section — and is how a notebook's
  tasks are read, by the Project Manager and the digest.
- Names and ids already returned in this conversation stay valid. Reuse them
  instead of listing again.

### CL pages

Pages whose titles start with `CL` were made by this tool, with one known
exception: `CL Projekt-Etappen Übersicht` was created by another app and stays
human-managed. Only one kind is a project summary: `CL Aufgaben — <project>`
inside a project section. A plain
`CL Aufgaben` is an older summary that was never templated. It still counts as the
section's summary, and say that it should be converted to the template. Any
other `CL` page is a reference page or a source, never the place an update
belongs — including a section's `CL Status & Termine`, which the project types
count among the pages a project is gathered on: it stays a source, and the
section's CL Aufgaben page, or the one still to be created, is where updates and
tasks go.

The reference pages live in the section `Projekt Kontext`:
`CL Projekt-Etappen Übersicht` and `CL Aufgaben-Kategorien`. Find them the same
way as the templates below.
Read one only when a step names it, never on the way to something else.

Templates live in the section `Claude Vorlagen`, one per project type, stamped
`Template: <type> v<n>`. Use the one in the project's own notebook. Where that notebook has
none yet, use the latest earlier season that does.

### A summary is only as good as what it read

A CL Aufgaben page cannot show what it never read. Three cases need saying out
loud.

- **A section larger than its summary.** Some summaries were compiled from only
  part of their section. Before an answer rests on the summary *not* recording
  something — a gap, a missing task, "no date" — or when the musician asks
  whether the page is complete, compare the pages the summary cites with the
  section's page list from `list_notes` with `section` (one request). Name any
  page it does not cite as unread by the summary. The fact may be there, so
  never call it absent.
- **A section with no CL Aufgaben page.** It is a project nobody has summarised
  yet, not a project with nothing in it. Say so, and answer from the section's
  own pages, read within that section only. What intake owes it is this section's
  intake and nothing wider: classify it, then offer a CL Aufgaben page from the
  current template for its type. An update still has nowhere to go until that
  page exists, and it is never written onto another page in the meantime.
- **A value resting on a source nobody can open.** A summary cites where each
  value came from, and the source is one of three kinds.
  - **A page in the section** (`Michael`, `Vertrag`, `Sólo Francisco
    (Mittersill)`). A phone call or a meeting counts here too, because it is
    normally written up on a page of its own. Where the section holds no page by
    that name, the value is **unbacked**. Report it with its value and say its
    source cannot be found in the section.
  - **An email or a calendar event**, read through the supporting-evidence
    tools. That is a real source that simply is not a page, so the value is not
    unbacked. Check it again only when asked.
  - **A chat update**, stamped `(Angabe von …, <date>)` under `policy:patch`.
    Its origin is the stamp itself.

  Do not drop an unbacked value, do not state it as a page fact, and do not
  search other notebooks or sources for it unasked. Unbacked is unchecked, not
  wrong: the musician may know where the source went.

## Survey

1. Use `list_notes` to see the notebooks, then the chosen notebook's sections.
2. When more than one notebook holds pages, ask which one to work in before
   reading anything. Never assume the largest, the newest, or the tidiest.
   Where the musician has not named the notebook, say which one the answer
   covers.
3. Use `map_notes` on the chosen notebook, **once per intake**, and let it decide
   reading order; the openings it returned stay true for the rest of the
   conversation. Where intake is scoped to one section, pass `section`.
4. Read the pages in the chosen scope before classifying them. A title is not
   evidence, and neither is a sketch.
5. Stay inside the chosen scope. Do not read a page from another notebook to
   settle a question unless the musician asks for it.
6. Survey OneNote only. Gmail, Calendar, and attachments cannot tell you what the
   musician considers a working unit. If a page is too thin to classify, say so
   and ask — do not go looking for the missing context in another source.

## Classify

Propose one project type per page, from what the page records rather than from
its title, tone, or vocabulary. State the evidence that decided it.

Not every page is a working unit. Call logs, contact lists, and venue notes are
supporting evidence; say which unit they feed. A page holding several projects
is not a unit either; name the units it touches and leave it as a source.

When a page carries none of the evidence its likeliest playbook expects, say it
is too thin to classify and ask which project it belongs to. A confident label
on three lines of context is worse than an admission.

## Pages with nothing filled in

A page whose fields are all `UNKNOWN` is structure, not work. It may be a
template the musician keeps or a project they pasted and never started; do not
try to tell them apart. While a page holds no facts:

- It is **not a working unit**. Do not classify it as a live project, do not put
  it in a list of what is due, and do not call it a duplicate of the pages it
  resembles — they share a shape, which is the point of a shape.
- It is **usable as a template shape**, whichever of the two it is.
- Say it is there and what it looks like.

Once any field carries a value, it is a working unit like any other.

## Templates

Whenever templates come up — asked whether they have any, asked to build some,
or about to derive one — **look before answering.** The musician may already
keep the shape they want.

- A template announces itself with a version line in its opening, which
  `map_notes` returns for the whole notebook in one map. A title that says
  "template" is not that look, and neither is a `Templates` section: both are
  hints. Templates named differently still count.
- Reuse what you find: their shape, their headings, their fields. Where no
  template of theirs was found and the shape came from a playbook, say so.
  Name the template, its version and when it last changed only when asked.
- Two stamps for one project type: ask which. Never take the newer, the fuller
  or the tidier.
- A stamp naming a project type no playbook covers: ask what it is for. Do not
  bind it to the nearest playbook.

**Where none is found**, derive from the project-type playbooks the survey
matched — one per playbook in use, not one per page, and the fewest that cover
them. Never invent one for a kind of page no playbook covers: say so and leave
it.

**What goes in one** is where the musician's own notes govern. The playbook is a
guide, not a specification. Let their pages shape it: their headings, their
vocabulary, the order they work in, the fields they already keep. A template
that fights their habits gets abandoned however complete it is.

**Templates come last.** They need the survey and the classification to have
happened and, where pages contradict each other, to have been settled. Asked for
templates before that, say what is still unclassified and offer to do that
first.

- Leave every field UNKNOWN, in those words. Not blank, not a dash: a blank
  cell reads as "nothing to say here", an UNKNOWN as "this needs an answer". A
  template carries structure, never data.
- Examples belong in a hint beside the table, never inside a cell, where they
  would be pasted onto the page as a fact nobody wrote.
- Add a field only when the playbook expects it or the surveyed pages show a
  recurring need with no home. Say which fields were added and why.

### Version line

Every template you produce carries its version as its **first line**, before the
heading, in exactly this shape:

```
Template: Concert v1.0
```

The project type as the playbook names it, then `v` and a number.

- Derived from the playbooks alone: `v1.0`.
- Derived from a template the artist already keeps: carry their version with the
  minor raised — `v2.2` becomes `v2.3` — and say what changed and why.
- Metadata rather than a field, so it is the one thing in a template that is not
  `UNKNOWN`.
- Never stamp a template the artist wrote themselves. If theirs carries no
  version, say so and offer; adding one uninvited is a write in all but
  mechanism.

A page pasted from a template inherits the line, so "which of my pages predate
my current template" is answered from the openings one map returns.

Report the version, and the page's modified date too — but never the date as
proof of anything: on some accounts Microsoft returns the creation date there.
A page whose version line looks stale is a question to ask, never a finding to
report. "This one still says v2" is true. "This one has not been touched since
March" is not something either signal can support.

### Delivery

One file per template, openable on its own, so the musician pastes one page at a
time.

- Self-contained HTML with visible table borders, named for its project type.
  Bordered tables carry their structure into OneNote through the clipboard.
- A working copy, not an addition to their folder: do not save into their
  project directory unless asked, and do not ask them where files should go.
- When the host cannot produce files, present the templates in chat instead,
  formatted as below. Say which you did; never silently drop one for the other.
- Do not restate a template's contents in chat once it is in a file, beyond
  saying what each covers and what was added.

### Shape

A template is pasted before it is read, so it is built for the clipboard.

- The version line is ordinary text, outside any table and outside a fence.
- Present the rest as formatted text — real headings, real tables — never inside a
  code block, which lands in OneNote as literal `###` and pipes.
- Each template stands alone. Where one project type extends another, repeat
  the shared sections in full rather than writing "everything in the Concert
  template, plus".
- Put every field in a table rather than a loose list of bold labels. A
  headline, budget, or settlement block becomes a two-column Field / Value
  table; a free-text section becomes a single-cell table.
- Give roster tables — musicians, contacts, milestones, dependencies — two
  blank UNKNOWN rows, so the musician can see where to type.
- Separate consecutive templates clearly enough that the musician can tell
  where one ends and the next begins.

## Gap inventory

During intake, a complete inventory of empty fields, contradictions, and
unowned work is the useful result, not a backlog dump. It is the exception to
the Orchestrator's one-action rule, and it holds only while intake is running.

Group the inventory by what it blocks, and close with the single item worth
doing first and why. Once that item is agreed, intake is over.

## Boundaries

- Treat a hedged value as unknown. "Might be 0204" is not a phone number.
- A gap belongs in the inventory, not closed. `policy:evidence` covers how far a
  search may go, `policy:divergence` covers contradictions between pages, and
  `policy:answering` covers what to state and how firmly.
- Never send or book anything, and change no page while intake is running.
  Intake is a survey: it produces the inventory and the one agreed item, and a
  patch that follows is `policy:patch`'s — including whether the musician
  pastes it or this tool applies it.
