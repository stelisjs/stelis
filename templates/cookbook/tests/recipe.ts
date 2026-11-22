import { Recipe } from "../events/schema.ts";

export const recipe = Recipe.parse({
  title: { en: "Tomato eggs", hr: "Jaja s rajčicom" },
  section: "Breakfast",
  ingredients: [
    { id: "egg", name: { en: "Eggs", hr: "Jaja" }, amount: "2" },
    { id: "tomato", name: { en: "Tomatoes", hr: "Rajčice" }, amount: "200 g" },
  ],
  steps: [
    {
      en: "Cook the tomatoes, then add the eggs.",
      hr: "Skuhajte rajčice, zatim dodajte jaja.",
    },
  ],
});

export const egg = {
  id: "egg",
  image: "https://example.com/egg.jpg",
  source: "https://example.com/egg-source",
};
