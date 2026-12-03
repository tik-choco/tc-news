import { expect, it } from "vitest";
import { en, ja } from "./messages";
import { zh } from "./locales/zh";

it.each(Object.entries({ ja, en, zh }))(
  "%s has a non-empty string for every catalog key",
  (_locale, messages) => {
    const localeMessages: Record<string, Record<string, string>> = messages;
    const missing = Object.entries(ja).flatMap(([section, source]) =>
      Object.keys(source)
        .filter((key) => {
          const value = localeMessages[section]?.[key];
          return typeof value !== "string" || value.trim() === "";
        })
        .map((key) => `${section}.${key}`),
    );

    expect(missing).toEqual([]);
  },
);
