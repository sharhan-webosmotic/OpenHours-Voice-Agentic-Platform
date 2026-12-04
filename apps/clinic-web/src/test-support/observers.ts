/**
 * Stand-ins for the two layout observers jsdom does not have.
 *
 * jsdom does no layout, so there is nothing for either to report. The document viewer uses
 * both: a size that never changes is the truth here, and treating every element as in view
 * is what lets a test see a PDF page drawn.
 */

class ResizeObserverStandIn implements ResizeObserver {
  observe(): void {
    // No layout in jsdom, so a size never changes and there is nothing to report.
  }

  unobserve(): void {
    // Nothing is held per element.
  }

  disconnect(): void {
    // Nothing is held per element.
  }
}

class IntersectionObserverStandIn implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = '0px';
  readonly scrollMargin = '0px';
  readonly thresholds: readonly number[] = [0];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    const entry = {
      target,
      isIntersecting: true,
      intersectionRatio: 1,
      time: 0,
      boundingClientRect: target.getBoundingClientRect(),
      intersectionRect: target.getBoundingClientRect(),
      rootBounds: null,
    } satisfies IntersectionObserverEntry;
    this.callback([entry], this);
  }

  unobserve(): void {
    // Nothing is held per element.
  }

  disconnect(): void {
    // Nothing is held per element.
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

export const installObserverStandIns = (): void => {
  globalThis.ResizeObserver = ResizeObserverStandIn;
  globalThis.IntersectionObserver = IntersectionObserverStandIn;
};
