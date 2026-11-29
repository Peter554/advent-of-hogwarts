import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const stories = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "src/data/stories" }),
  schema: z.object({
    title: z.string(),
    date: z.string(),
  }),
});

export const collections = { stories };
