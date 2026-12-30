const numericCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export const sortByDateDesc = <T>(items: T[], getDate: (item: T) => Date): T[] =>
  [...items].sort((a, b) => getDate(b).valueOf() - getDate(a).valueOf());

export const sortByNumericStringAsc = <T>(items: T[], getValue: (item: T) => string): T[] =>
  [...items].sort((a, b) => numericCollator.compare(getValue(a), getValue(b)));

export const sortByNumericStringDesc = <T>(items: T[], getValue: (item: T) => string): T[] =>
  [...items].sort((a, b) => numericCollator.compare(getValue(b), getValue(a)));

export const sortByDateDescThenNumericDesc = <T>(
  items: T[],
  getDate: (item: T) => Date,
  getValue: (item: T) => string,
): T[] =>
  [...items].sort(
    (a, b) =>
      getDate(b).valueOf() - getDate(a).valueOf() ||
      numericCollator.compare(getValue(b), getValue(a)) ||
      getValue(b).localeCompare(getValue(a), 'en'),
  );

const compareSlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const sortEssaysByPubDateDesc = <T extends { id: string; data: { pubDate: Date } }>(
  essays: readonly T[],
): T[] =>
  [...essays].sort(
    (a, b) =>
      b.data.pubDate.valueOf() - a.data.pubDate.valueOf() || compareSlugAsc(a.id, b.id),
  );

export const sortBitsByPubDateDesc = <
  T extends { id: string; data: { pubDate: Date; bitNumber: string } },
>(
  bits: readonly T[],
): T[] =>
  [...bits].sort(
    (a, b) =>
      b.data.pubDate.valueOf() - a.data.pubDate.valueOf() ||
      (Number.parseInt(b.data.bitNumber, 10) || 0) - (Number.parseInt(a.data.bitNumber, 10) || 0) ||
      compareSlugAsc(a.id, b.id),
  );
