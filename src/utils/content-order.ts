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

export const sortEssaysByPubDateDesc = <T extends { data: { pubDate: Date } }>(
  essays: readonly T[],
): T[] => sortByDateDesc([...essays], (essay) => essay.data.pubDate);

export const sortBitsByPubDateDesc = <
  T extends { data: { pubDate: Date; bitNumber: string } },
>(
  bits: readonly T[],
): T[] =>
  sortByDateDescThenNumericDesc(
    [...bits],
    (bit) => bit.data.pubDate,
    (bit) => bit.data.bitNumber,
  );
