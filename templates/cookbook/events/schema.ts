import { z } from "zod";

export const Language = z.enum(["en", "hr"]);
export type Language = z.infer<typeof Language>;
export const Text = z.object({
  en: z.string().trim().min(1),
  hr: z.string().trim().min(1).optional(),
});
export type Text = z.infer<typeof Text>;
export const IngredientId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const Ingredient = z.object({
  id: IngredientId,
  name: Text,
  amount: z.string().trim(),
});
export const Recipe = z.object({
  title: Text,
  section: z.enum([
    "Breakfast",
    "Starters",
    "Soups",
    "Salads",
    "Mains",
    "Sides",
    "Bakes",
    "Desserts",
    "Drinks",
    "Basics",
  ]),
  ingredients: z
    .array(Ingredient)
    .min(1)
    .refine(
      (items) => new Set(items.map((item) => item.id)).size === items.length,
      "List each ingredient once, combining its amounts.",
    ),
  steps: z.array(Text).min(1),
  images: z.array(z.url().regex(/^https?:\/\//)).default([]),
  source: z
    .url()
    .regex(/^https?:\/\//)
    .optional(),
  prepTime: z.string().optional(),
  cookTime: z.string().optional(),
  servings: z.string().optional(),
  difficulty: Text.optional(),
  protein: z.string().optional(),
  carbs: z.string().optional(),
  fat: z.string().optional(),
});
export type Recipe = z.infer<typeof Recipe>;
export const PantryItem = z.object({
  id: IngredientId,
  name: Text,
  quantity: z.string().trim(),
  stock: z.enum(["plenty", "low", "out"]),
  location: z.enum(["pantry", "fridge", "freezer"]),
});
export type PantryItem = z.infer<typeof PantryItem>;
export const PantryTab = z.enum(["pantry", "index", "recipe"]);
export type PantryTab = z.infer<typeof PantryTab>;
