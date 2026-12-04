import { expect, it } from "vitest";
import { translate } from "./index";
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

it.each(["es", "fr", "ko"] as const)(
  "%s resolves every catalog key to non-empty text",
  (locale) => {
    const keys = Object.entries(ja).flatMap(([section, source]) =>
      Object.keys(source).map((key) => `${section}.${key}`),
    );
    const missing = keys.filter((key) => {
      const value = translate(locale, key).trim();
      return value === "" || value === key;
    });

    expect(missing).toEqual([]);
  },
);

const OTHER_APPS_KEYS = ["otherAppsHeading", "otherAppsHint", "otherAppsChatDesc", "otherAppsNoteDesc"] as const;

it.each(Object.entries({ ja, en, zh }))(
  "%s describes the other TC apps in Settings in its own words",
  (locale, messages) => {
    for (const key of OTHER_APPS_KEYS) {
      expect(messages.settings[key].trim()).not.toBe("");
      if (locale !== "en") expect(messages.settings[key]).not.toBe(en.settings[key]);
    }
  },
);
