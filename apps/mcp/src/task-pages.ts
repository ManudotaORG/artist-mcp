/**
 * Which page in a section holds its tasks: the CL Aufgaben page. Shared by
 * `list_notes`, `map_notes` tasks mode and the hosted task view, so they cannot
 * disagree.
 */
import { sectionKey } from './notes.js';

/** The older, untemplated title. Still a target, named as due for conversion. */
export const LEGACY_UPDATE_TARGET = 'cl aufgaben';

/**
 * `CL Aufgaben — <project>`: only the prefix up to the dash is fixed. `CL
 * Aufgaben-Kategorien` is a reference page, not a target.
 */
export const isUpdateTarget = (title: string): boolean => {
  const key = sectionKey(title);
  return key === LEGACY_UPDATE_TARGET || /^cl aufgaben [—–-] \S/.test(key);
};

type PageLike = { title: string; section: string | null; notebook?: string | null };
type SectionLike = { name: string; notebook: string | null };

/**
 * Per section: its one CL Aufgaben page, or the fact that it has none or
 * several. None and several read nothing, since picking one of two would report
 * part of a project's tasks as all of them.
 */
export const pickTaskPages = <P extends PageLike, S extends SectionLike>(
  sections: readonly S[],
  pages: readonly P[],
): { toRead: P[]; without: S[]; several: { sec: S; pages: P[] }[] } => {
  const inSection = (page: P, sec: S) =>
    page.section === sec.name && (page.notebook ?? null) === (sec.notebook ?? null);
  const toRead: P[] = [];
  const without: S[] = [];
  const several: { sec: S; pages: P[] }[] = [];
  for (const sec of sections) {
    const targets = pages.filter((p) => inSection(p, sec) && isUpdateTarget(p.title));
    if (targets.length === 1) toRead.push(targets[0]);
    else if (targets.length === 0) without.push(sec);
    else several.push({ sec, pages: targets });
  }
  return { toRead, without, several };
};
