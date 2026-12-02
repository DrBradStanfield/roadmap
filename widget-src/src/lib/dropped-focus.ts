/**
 * Whether the focus was dropped, not placed, so `target` may take it (US-19 AC3a/AC4, US-03 AC10).
 * Dropped: on the page itself, or on a container that holds `target`. Safari does not focus a
 * clicked button; it focuses the nearest focusable ancestor, such as a theme's `<main tabindex="-1">`
 * (microvitamin.com), and a container is not a place a person chose over what it holds.
 * A focus on any other element (another control, a field, an iframe) was placed, and stays.
 */
export function focusDropped(target: Element): boolean {
  const now = document.activeElement;
  return !now || now === document.body || now.contains(target);
}
