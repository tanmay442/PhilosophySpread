import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { CONTENT_TAGS } from './constants/content-tags';
import { AUTHOR_IDS } from './constants/authors';
import { LOGIC_SECTION_IDS } from './constants/logic-modules';

const tagsSchema = z
  .array(z.enum(CONTENT_TAGS))
  .min(1)
  .refine((tags) => new Set(tags).size === tags.length, "tags must be unique");

const baseContentSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  author: z.enum(AUTHOR_IDS),
  category: z.string().trim().min(1),
  tags: tagsSchema,
  pubDate: z.coerce.date(),
});

const essays = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/essays" }),
  schema: baseContentSchema.extend({
    imageSrc: z.string().min(1),
    imageAlt: z.string().min(1),
    featured: z.boolean().default(false),
  }),
});

const logicModules = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/logic-modules" }),
  schema: z.object({
    moduleNumber: z.string(),
    title: z.string(),
    description: z.string(),
    section: z.enum(LOGIC_SECTION_IDS),
    difficulty: z.enum(["Beginner", "Intermediate", "Advanced"]),
    prerequisites: z.array(z.string()).default([]),
  }),
});

const bits = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/bits" }),
  schema: baseContentSchema.extend({
    bitNumber: z.string().regex(/^\d+$/, 'must be digits, e.g. "01"'),
  }),
});

const pages = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/pages" }),
  schema: z.object({
    title: z.string(),
    lastUpdated: z.coerce.date(),
  }),
});

export const collections = { essays, logicModules, bits, pages };
