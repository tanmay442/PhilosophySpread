import type { CollectionEntry } from 'astro:content';
import { AUTHORS, AUTHORS_BY_ID, type Author, type AuthorId } from '../constants/authors';
import { absoluteSiteUrl } from './seo';

export const getAuthorById = (id: string): Author => {
  const author = AUTHORS_BY_ID.get(id);
  if (!author) {
    throw new Error(`Unknown author id "${id}". Add the author to src/constants/authors.ts.`);
  }
  return author;
};

export const getAuthorProfilePath = (id: string): string => `/authors/${id}/`;

export const getAuthorSeoProps = (author: Author, siteUrl: URL) => ({
  author: author.name,
  authorUrl: absoluteSiteUrl(getAuthorProfilePath(author.id), siteUrl),
  authorSameAs: author.links.map((link) => link.url),
});

interface AuthoredContent {
  essays: CollectionEntry<'essays'>[];
  bits: CollectionEntry<'bits'>[];
}

export const groupContentByAuthor = (
  essays: readonly CollectionEntry<'essays'>[],
  bits: readonly CollectionEntry<'bits'>[],
): Map<AuthorId, AuthoredContent> => {
  const grouped = new Map<AuthorId, AuthoredContent>(
    AUTHORS.map((author) => [author.id, { essays: [], bits: [] }]),
  );

  for (const essay of essays) {
    grouped.get(essay.data.author)?.essays.push(essay);
  }
  for (const bit of bits) {
    grouped.get(bit.data.author)?.bits.push(bit);
  }

  return grouped;
};
