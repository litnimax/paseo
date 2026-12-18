export function mergeWithRemainder(input: {
  currentOrder: string[];
  reorderedVisibleKeys: string[];
}): string[] {
  const reorderedSet = new Set(input.reorderedVisibleKeys);
  const remainder = input.currentOrder.filter((key) => !reorderedSet.has(key));
  return [...input.reorderedVisibleKeys, ...remainder];
}

export function hasVisibleOrderChanged(input: {
  currentOrder: string[];
  reorderedVisibleKeys: string[];
}): boolean {
  const visibleSet = new Set(input.reorderedVisibleKeys);
  const currentVisible = input.currentOrder.filter((key) => visibleSet.has(key));
  if (currentVisible.length !== input.reorderedVisibleKeys.length) {
    return true;
  }
  return input.reorderedVisibleKeys.some((key, index) => currentVisible[index] !== key);
}

/**
 * Writes a reordered subset back into the slots it already held, leaving every other key where it
 * was. For lists shown in several independent groups, where moving one group's keys to the front
 * would shift the others. Keys the current order lacks fall back to `mergeWithRemainder`.
 */
export function mergeInPlace(input: {
  currentOrder: string[];
  reorderedVisibleKeys: string[];
}): string[] {
  const reordered = new Set(input.reorderedVisibleKeys);
  const slots = input.currentOrder.flatMap((key, index) => (reordered.has(key) ? [index] : []));
  if (slots.length !== reordered.size) return mergeWithRemainder(input);
  const next = [...input.currentOrder];
  slots.forEach((slot, index) => {
    next[slot] = input.reorderedVisibleKeys[index]!;
  });
  return next;
}
