import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';

const CONTENT_TAGS = [
  "Logic",
  "Neuroscience",
  "Metaphysics",
  "Ethics",
  "Existentialism",
  "Psychology",
  "Evolutionary Biology",
  "Paradox",
  "Science",
  "Thought Experiments",
] as const;

const tagsSchema = z
  .array(z.enum(CONTENT_TAGS))
  .min(1)
  .refine((tags) => new Set(tags).size === tags.length, "tags must be unique");

const baseContentSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  author: z.string().trim().min(1).default("Anonymous"),
  category: z.string().trim().min(1),
  tags: tagsSchema,
  pubDate: z.coerce.date(),
});

const essays = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/essays" }),
  schema: baseContentSchema.extend({
    contentType: z.literal("essay").default("essay"),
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
    category: z.string(),
    difficulty: z.enum(["Beginner", "Intermediate", "Advanced"]),
    prerequisites: z.array(z.string()).default([]),
  }),
});

const bits = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/bits" }),
  schema: baseContentSchema.extend({
    contentType: z.literal("bit").default("bit"),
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
