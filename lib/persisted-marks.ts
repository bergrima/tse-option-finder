type MarkStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readMarkedIds(storage: MarkStorage, key: string): string[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    return Array.isArray(saved) && saved.every(id => typeof id === 'string') ? saved : [];
  } catch { return []; }
}

export function toggleStoredMark(storage: MarkStorage, key: string, id: string) {
  const marks = new Set(readMarkedIds(storage, key));
  if (marks.has(id)) marks.delete(id);
  else marks.add(id);
  storage.setItem(key, JSON.stringify([...marks]));
}
