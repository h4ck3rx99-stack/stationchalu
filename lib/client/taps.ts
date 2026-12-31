/**
 * Guards the partner's phone against stray taps. When the phone offers
 * something else, such as the next question, taps do nothing for a moment. So a
 * tap meant for the old content, or the second half of a double tap, can never
 * answer what has just appeared under the finger.
 *
 * A panel says what it offers in `data-offer`, in one place or several. Only a change of that starts
 * the wait: never a number, a colour or something that moved.
 */

/** Our assumption: long enough for a slow double tap, short enough not to be in the way. */
export const SETTLE_MS = 1_000;

/** Put this on a control that may act at once: it is always the safe direction, or changes nothing. */
export const INSTANT = { "data-instant": "" } as const;

/** Watches one panel. A child with `data-settle-ms` asks for more time. Returns how to stop. */
export function guardTaps(panel: HTMLElement): () => void {
  let known: string | undefined;
  /** The offer has not been on screen yet, and its wait begins only then. */
  let unseen = false;
  let readyAt = 0;
  let pressedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const look = (): void => {
    const offer = [...panel.querySelectorAll<HTMLElement>("[data-offer]")].map((each) => each.dataset.offer).join("|");
    const longer = panel.querySelector<HTMLElement>("[data-settle-ms]")?.dataset.settleMs;
    if (offer === known && !unseen) return;
    known = offer;
    // Changing tabs starts no wait, except for a danger question that nobody has seen yet.
    unseen = longer !== undefined && panel.clientHeight === 0;
    clearTimeout(timer);
    panel.dataset.settling = "";
    readyAt = Infinity;
    if (unseen) return;
    const wait = Number(longer ?? SETTLE_MS);
    readyAt = performance.now() + wait;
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
  changes.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-offer"] });
  // A panel that comes to the front, as with a new tab, changes size.
  const sizes = new ResizeObserver(look);
  sizes.observe(panel);
  document.addEventListener("pointerdown", press, true);
  panel.addEventListener("click", click, true);
  look();
  return () => {
    changes.disconnect();
    sizes.disconnect();
    clearTimeout(timer);
    document.removeEventListener("pointerdown", press, true);
    panel.removeEventListener("click", click, true);
  };
}
