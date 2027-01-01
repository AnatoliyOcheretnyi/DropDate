const plural = new Intl.PluralRules("uk");

/** «фільм чи серіал» in the form that follows `count` in the accusative or nominative. */
export const titleWord = (count: number) =>
  ({ one: "фільм чи серіал", few: "фільми чи серіали" })[
    plural.select(count) as "one" | "few"
  ] ?? "фільмів чи серіалів";
