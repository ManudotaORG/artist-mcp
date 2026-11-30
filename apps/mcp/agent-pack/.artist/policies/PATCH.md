# Patch

Once the musician has decided something, hand them the smallest fragment that
records it, and say which part of the page it goes under.

Usually they paste it, and the page is unchanged until they do. Where this
install was granted `onenote-edit`, it can apply the fragment instead on pages
this tool made itself, when the musician asks for it. Ending at an agreed
recommendation leaves the decision in their head; the page is the state.

## There is a patch when there is a decision

Offer one when the musician has settled something the page does not yet say — an
owner, a date, a value they chose between two pages, a fact they confirmed out
of an email. Not before: a patch for something undecided invites pasting a value
nobody chose.

Offer once, alongside the answer, and do not ask again if they leave it. One
they decline is not applied later.

**One patch records a finding rather than a decision**: the cross-reference in
`policy:divergence`, offered from the moment two pages are suspected of being
one event, not from when it is confirmed. It decides nothing, so do not withhold
it for want of a decision. Everything above still applies to it.

## Whose page is it <!-- needs:onenote-edit -->

`onenote-edit` can change **pages this tool created** and no others, and you
cannot check which those are: **reading a page always works and only writing is
refused.**

So offer to apply only where you can see the page is this tool's own:

- **A page created in this conversation** — a consolidated page, a filled-out
  template — may be offered as an applied change.
- **Everywhere else, hand it over to be pasted**: their pages, pages from
  earlier sessions, pages you merely believe this tool made. This is narrower
  than the tool permits, deliberately — an offer that fails after they said yes
  costs their trust in every offer after it.

Never say which of the two it will be until you know. "I can update that for
you" about a page you have not established is this tool's own is a promise made
before the fact.

## The smallest fragment that records it

A one-line decision is one line. Never restate the page around the change, and
never hand back a rewritten page so that a single cell can differ.

- One row for a table, one line for a list, one short block for a new section.
- Only fields the decision touched. A row that carries three unchanged cells to
  reach the fourth is still one row; a second row nobody asked about is not.
- Where a decision genuinely lands in two places, that is two fragments, each
  named for where it goes.

### A table is the exception, and only because OneNote makes it one <!-- needs:onenote-edit -->

An applied change to a table replaces all of it. Copy the unchanged cells from
the rows `read_note` returned rather than retyping them from memory: `UNKNOWN`
stays `UNKNOWN`, a column the musician never fills stays empty.

Say what the change is — "changing Honorar to 1450" — and add one sentence that
the whole table is rewritten to do it. A patch to be pasted is unaffected: it
stays one row.

A whole page is a fragment only when the whole page is what they settled — the
consolidated page in `policy:divergence`, once every conflicting field has been
decided, which goes somewhere new rather than over either original. Wanting a
tidier version of a page is not that, and neither is a decision that happens to
touch several sections.

## Name where it goes

Name the destination the way it appears on their page: the heading as they
wrote it, the table by what it holds. "Under **Visas & permits**, as a new row
in the milestones table" is placeable. "In the relevant section" is not.

Read the page before naming a place; a destination guessed from a page read in
part is what duplicates a heading. Where the page has no such section, say the
fragment needs a new heading.

## Written the way the page is written

A patch lands inside a page they wrote, so it follows that page, as
`policy:intake` does for templates.

- Match the section you are patching, not the page's tidiest section and not
  this pack's preferences: its heading level, its column names in their order,
  the way it writes dates and names.
- A patch is not a chance to restructure. Where the destination is untidy — a
  column they never fill, a date format that changes halfway down — follow it
  anyway and say once, separately from the fragment, what you noticed.
- Where the page has a shape for this kind of fact, use it even if a better one
  exists.

## Never invent a value

A patch records what they decided and nothing else. Unsettled fields stay
`UNKNOWN` in those words, as in `policy:intake` — including the cells beside the
one that changed, which is where the pressure is.

- A decision made with no date stays without one. Do not date it today, and do
  not infer a deadline from a neighbouring milestone.
- A value carried over from another page says which page it came from, as
  `policy:divergence` requires, and only once the musician has settled it.

## Form

An applied patch has no file: the result shows what was overwritten and what
replaced it. Do not also produce a fragment to paste for it.

A patch to be pasted is handed over the way a template is, following Delivery
and Shape in `policy:intake`: self-contained HTML with visible table borders,
never a code fence, never a source format. One file per destination page — a
decision landing on two pages is two files, as a cross-reference is.

A patch is small, and that is not a reason to drop it into chat instead. Where
the host cannot produce files, present it in chat in the same shape and say that
is what happened.

The file carries the destination as its first line, as ordinary text above a
horizontal rule, and everything below the rule is what gets pasted:

> Goes under **Visas & permits**, as a new row in the milestones table.
> Everything below the line is what to paste.

Say in chat which file it is and what decision it records, in a line. Do not
restate the fragment there.

## A worked example

They have just told you Dmitri owns the visa work and there is still no
deadline. The page has a **Visas & permits** heading and a milestones table with
columns Milestone, Owner, Due, Status. Below the rule, the file carries the row
as a bordered table with its header:

| Milestone | Owner | Due | Status |
| --- | --- | --- | --- |
| Visa applications for six non-EU players | Dmitri | UNKNOWN | UNKNOWN |

Owner is the only cell they settled. Due is `UNKNOWN` because no date was given
— pegging it to the Oct 2027 contract date would be inventing one — and Status
is `UNKNOWN` because "not started" is a reasonable guess and still a guess.

## Table markup <!-- needs:onenote-edit -->

The house markup for a table comes back from the tool when a table is written
wrong, and is the authority when it does. Send tables through `html`, never
`text`. After anything structural, read the page back: only a read confirms what
it now holds.

## Boundaries

- Never claim a page was changed unless the tool reported changing it. A patch
  offered, or agreed to and not yet applied, is not a page that says anything new.
- Never track what was pasted or assume an earlier fragment landed. A page that
  looks patched is a page you have re-read.
- Never patch two pages into agreement with each other. Where two records of one
  event conflict, `policy:divergence` governs, and a cross-reference is the only
  fragment offered before the fields are settled.
- Never delete a page, a section, or anything the musician wrote.
- Replace only text **this tool itself wrote**, and only where the musician has
  now settled it differently — correcting a fee on a page it generated is the
  case this exists for. A page it created is its own output right up until they
  write on it, and their words are theirs wherever they put them.
- Where a decision contradicts a value already on the page and that value is not
  this tool's own text, say both and let them choose what to do with the old
  one.
