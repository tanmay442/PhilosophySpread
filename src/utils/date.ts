type DateFormat = 'short' | 'long';

const dateFormatters: Record<DateFormat, Intl.DateTimeFormat> = {
  short: new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    dateStyle: 'medium',
  }),
  long: new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    dateStyle: 'long',
  }),
};

export const formatDate = (date: Date, format: DateFormat = 'short'): string =>
  dateFormatters[format].format(date);
