import { cleanup, render, within } from "@testing-library/preact";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "../lib/i18n";
import { SampleArticleReader } from "./SampleArticleReader";

afterEach(() => {
  cleanup();
  localStorage.removeItem("tc-news:locale");
});

it.each([
  ["ja", "サンプル記事", "雨の日の図書館"],
  ["en", "Sample article", "A rainy day at the library"],
  ["zh", "示例文章", "雨天的图书馆"],
  ["fr", "Sample article", "A rainy day at the library"],
])("shows the offline sample for %s", (locale, title, heading) => {
  localStorage.setItem("tc-news:locale", locale);
  const view = render(
    <LocaleProvider>
      <SampleArticleReader onClose={vi.fn()} onReadShared={vi.fn()} />
    </LocaleProvider>,
  );

  const reader = within(view.getByRole("dialog", { name: title }));
  expect(reader.getByRole("heading", { name: title, level: 1 })).toBeTruthy();
  expect(reader.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([heading]);
});
