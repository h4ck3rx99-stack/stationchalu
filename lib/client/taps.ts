/**
 * One guard for every tap. When what can be tapped on a panel changes, taps
 * there do nothing until it has been in place and still for a moment. So a tap
 * meant for the old content, or the second half of a double tap, can never act
 * on what has just appeared under the finger.
 */

/** Our assumption: long enough for a slow double tap, short enough not to be in the way. */
export const SETTLE_MS = 1_000;
/** A panel is looked at this often as well, to notice moves that neither observer sees. */
const LOOK_EVERY_MS = 150;

/** Put this on a control that may act at once: it is always the safe direction, or changes nothing. */
export const INSTANT = { "data-instant": "" } as const;

/** What can be tapped on the panel, and where. Scrolling does not count: that is the person's own doing. */
function layout(panel: HTMLElement): string {
  const controls = panel.querySelectorAll<HTMLElement>("button:not([data-instant]), a[href]:not([data-instant])");
  return [...controls].map((control) => {
    const box = control.getBoundingClientRect();
    const scroller = control.closest<HTMLElement>("[data-scrolls]");
    const [x, y] = [box.left, box.top + (scroller?.scrollTop ?? 0)].map(Math.round);
    return `${control.textContent}@${x},${y},${Math.round(box.width)},${Math.round(box.height)}`;
  }).join("|");
}

/** Watches one panel. A child with `data-settle-ms` asks for more time. Returns how to stop. */
export function guardTaps(panel: HTMLElement): () => void {
  let known = "";
  let readyAt = 0;
  let pressedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const look = (): void => {
    const now = layout(panel);
    if (now === known) return;
    known = now;
    const longer = panel.querySelector<HTMLElement>("[data-settle-ms]")?.dataset.settleMs;
    const wait = Number(longer ?? SETTLE_MS);
    readyAt = performance.now() + wait;
    panel.dataset.settling = "";
    clearTimeout(timer);
    timer = setTimeout(() => delete panel.dataset.settling, wait);
  };
  const press = (event: Event): void => {
    pressedAt = event.timeStamp;
  };
  const click = (event: MouseEvent): void => {
    look();
    if (event.target instanceof Element && event.target.closest("[data-instant]") !== null) return;
    // `detail` is 0 for a key press, which has no pointer behind it.
    const began = event.detail === 0 ? event.timeStamp : pressedAt;
    if (began >= readyAt) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const changes = new MutationObserver(look);
  changes.observe(panel, { subtree: true, childList: true, characterData: true });
  // A panel that comes to the front, as with a new tab, changes size.
  const sizes = new ResizeObserver(look);
  sizes.observe(panel);
  const looking = setInterval(look, LOOK_EVERY_MS);
  document.addEventListener("pointerdown", press, true);
  panel.addEventListener("click", click, true);
  look();
  return () => {
    changes.disconnect();
    sizes.disconnect();
    clearInterval(looking);
    clearTimeout(timer);
    document.removeEventListener("pointerdown", press, true);
    panel.removeEventListener("click", click, true);
  };
}
