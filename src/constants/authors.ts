import { z } from 'astro/zod';

export const MAX_AUTHOR_LINKS = 4;

interface AuthorLink {
  label: string;
  url: string;
}

type AuthorLinks =
  | readonly []
  | readonly [AuthorLink]
  | readonly [AuthorLink, AuthorLink]
  | readonly [AuthorLink, AuthorLink, AuthorLink]
  | readonly [AuthorLink, AuthorLink, AuthorLink, AuthorLink];

export interface Author {
  id: string;
  name: string;
  bio?: string;
  links: AuthorLinks;
}

const authorLinkSchema = z.object({
  label: z.string().trim().min(1).max(40),
  url: z.url({ protocol: /^https?$/ }),
});

const authorSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().trim().min(1),
  bio: z.string().trim().min(1).max(300).optional(),
  links: z.array(authorLinkSchema).max(MAX_AUTHOR_LINKS).default([]),
});

export const createAuthorRegistry = (authors: readonly Author[]): ReadonlyMap<string, Author> => {
  const parsedAuthors = z.array(authorSchema).parse(authors);
  const registry = new Map<string, Author>();

  for (const author of parsedAuthors) {
    if (registry.has(author.id)) {
      throw new Error(`Duplicate author id "${author.id}" in the author registry.`);
    }
    registry.set(author.id, author as unknown as Author);
  }

  return registry;
};

export const AUTHORS = [
  {
    id: 'tanmay-goel',
    name: 'Tanmay Goel',
    links: [{ label: 'X', url: 'https://x.com/gtanmay442' }],
  },
] as const satisfies readonly Author[];

export type AuthorId = (typeof AUTHORS)[number]['id'];

export const AUTHOR_IDS = AUTHORS.map((author) => author.id);

export const AUTHORS_BY_ID: ReadonlyMap<string, Author> = createAuthorRegistry(AUTHORS);
