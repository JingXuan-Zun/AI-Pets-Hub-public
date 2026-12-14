// Pills under a character (screen watch, mic, web learning, live watch, daily approval,
// background task) each follow the character on their own. When several showed at once they sat
// on top of each other (2026-12-12). Each pill marks itself with data-under-pet-pill="<owner>";
// a pill moves down by the height of every pill of the same owner that comes before it in the page.
const GAP = 6;

export function underPetPillShift(pill: HTMLElement): number {
  const owner = pill.dataset.underPetPill;
  if (!owner) return 0;
  let shift = 0;
  for (const other of document.querySelectorAll<HTMLElement>(`[data-under-pet-pill="${owner}"]`)) {
    if (other === pill) break;
    shift += other.offsetHeight + GAP;
  }
  return shift;
}
