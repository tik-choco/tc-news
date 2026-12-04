import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "../lib/i18n";
import { FeedInbox } from "./FeedInbox";

vi.mock("../hooks/useLinkPreview", () => ({ useLinkPreview: () => null }));
vi.mock("./ArticleCard", () => ({ formatRelativeTime: () => "now" }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("tc-news:locale", "en");
});
afterEach(cleanup);

function renderInbox(length: number) {
  const items = Array.from({ length }, (_, i) => ({
    id: `${i}`, title: `A${i}`, feedId: `${i}`, feedLabel: `${i}`,
    link: `https://source${i}.example.com/news`, summary: "",
    publishedAt: i, fetchedAt: i,
  }));
  return render(
    <LocaleProvider>
      <FeedInbox items={items} hasFeeds selectedIds={new Set()}
        onToggleSelect={() => {}} onSelectMany={() => {}} onOpenItem={() => {}} />
    </LocaleProvider>,
  );
}

it("shows the remaining story count and updates it after each batch", () => {
  const { container, getByRole, queryByRole } = renderInbox(75);
  const count = () => container.querySelectorAll(".feed-item-card").length;

  expect(count()).toBe(30);
  fireEvent.click(getByRole("button", { name: "Show 30 more (45 stories left)" }));
  expect(count()).toBe(60);
  fireEvent.click(getByRole("button", { name: "Show 15 more (15 stories left)" }));
  expect(count()).toBe(75);
  expect(queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
});

it.each([29, 30])("omits the control when there are %i stories", (length) => {
  const { queryByRole } = renderInbox(length);
  expect(queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
});
