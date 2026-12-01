/**
 * Test helpers: fail with a clear message instead of `!` when an element or value that
 * the test expects is missing.
 */
export function query<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Élément introuvable : ${selector}`);
  }
  return element;
}

export function required<T>(value: T | null | undefined, what = 'valeur'): T {
  if (value === null || value === undefined) {
    throw new Error(`${what} introuvable`);
  }
  return value;
}

/** The button whose text contains `label`. */
export function buttonByText(root: ParentNode, label: string): HTMLButtonElement {
  return required(
    [...root.querySelectorAll('button')].find((button) => button.textContent?.includes(label)),
    `Bouton « ${label} »`,
  );
}
