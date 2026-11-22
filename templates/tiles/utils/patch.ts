export function patch<Item>(
  items: Record<string, Item>,
  id: string,
  change: Partial<Item>,
): Record<string, Item> {
  const item = items[id];
  return item === undefined
    ? items
    : { ...items, [id]: { ...item, ...change } };
}
