/** Where an actions menu opens: below its button when it fits, otherwise above it. Pure, so it is testable. */
export type MenuAnchor = { top: number; bottom: number; right: number };
export type MenuPlacement = { side: "down" | "up"; top: number; right: number; maxHeight: number };

const GAP = 4;
const EDGE = 8;

export function menuPlacement(anchor: MenuAnchor, menuHeight: number, viewWidth: number, viewHeight: number): MenuPlacement {
  const below = viewHeight - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const right = Math.max(EDGE, viewWidth - anchor.right);
  // Downwards is the default; go up only when the menu would be cut off and there is more room above.
  if (menuHeight <= below || below >= above) {
    return { side: "down", top: anchor.bottom + GAP, right, maxHeight: Math.max(0, below) };
  }
  const shown = Math.min(menuHeight, Math.max(0, above));
  return { side: "up", top: anchor.top - GAP - shown, right, maxHeight: Math.max(0, above) };
}
