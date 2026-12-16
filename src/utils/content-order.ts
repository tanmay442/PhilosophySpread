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
