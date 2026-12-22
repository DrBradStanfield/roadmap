// iOS/macOS Lockdown Mode can remove IntersectionObserver.
// Report visible so lazy content loads and scroll-driven behaviour stays active.
export function observeVisibility(
  el: Element,
  onChange: (visible: boolean) => void,
  options?: IntersectionObserverInit,
): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onChange(true);
    return () => {};
  }
  const observer = new IntersectionObserver(
    entries => onChange(entries.some(e => e.isIntersecting)),
    options,
  );
  observer.observe(el);
  return () => observer.disconnect();
}
