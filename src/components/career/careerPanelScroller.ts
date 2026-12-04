/**
 * The element a Career panel scrolls in. On a phone, pages outside the home·chat·opportunities pager scroll with the
 * document, so iOS Safari draws them under its toolbar; there the panel itself does not scroll.
 */
export function careerPanelScroller(node: Element | null | undefined): Element | null {
  const panel = node?.closest(".career-right-scroll");
  if (!panel) return null;
  return /^(auto|scroll)$/.test(getComputedStyle(panel).overflowY)
    ? panel
    : document.scrollingElement;
}

/** Where the scroller's visible area starts on screen; the document's starts at the top of the viewport. */
export function careerScrollerTop(scroller: Element) {
  return scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
}
