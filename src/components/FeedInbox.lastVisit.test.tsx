import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLastHomeVisit } from "../hooks/useLastHomeVisit";
import { mergeFeedItems } from "../lib/feedStore";
import { LocaleProvider } from "../lib/i18n";
import type { FeedItem } from "../types";
import { FeedInbox } from "./FeedInbox";

vi.mock("../hooks/useLinkPreview", () => ({ useLinkPreview: () => null }));

const VISIT_KEY = "tc-news:last-home-visit";

function story(id: string, title: string, fetchedAt: number, publishedAt: number): FeedItem {
  return {
    id, title, fetchedAt, publishedAt, summary: "",
    feedId: id, feedLabel: id, link: `https://example.com/${id}`,
  };
}

const newStory = story("new", "Ocean expedition", 300, 100);
const oldStory = story("old", "Election results", 200, 150);
const items = mergeFeedItems([oldStory], [{ ...oldStory, fetchedAt: 300 }, newStory]);

function Inbox({ stories = items }: { stories?: FeedItem[] }) {
  return (
    <LocaleProvider>
      <FeedInbox items={stories} hasFeeds lastVisitAt={useLastHomeVisit()} selectedIds={new Set()}
        onToggleSelect={vi.fn()} onSelectMany={vi.fn()} onOpenItem={vi.fn()} />
    </LocaleProvider>
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each([
  ["ja", "前回の訪問以降の新着"],
  ["en", "New since your last visit"],
  ["zh", "自上次访问以来的新条目"],
])("separates newly arrived stories in %s", (locale, label) => {
  localStorage.setItem("tc-news:locale", locale);
  localStorage.setItem(VISIT_KEY, "200");
  const { getByText } = render(<Inbox />);
  const divider = getByText(label);
  expect(divider.previousElementSibling?.contains(getByText(newStory.title))).toBe(true);
  expect(divider.nextElementSibling?.contains(getByText(oldStory.title))).toBe(true);
});

it("shows no divider on the first visit and records when Home is left", () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(Date, "now").mockReturnValue(400);
  const { container, unmount } = render(<Inbox />);
  expect(container.querySelector(".feed-inbox-visit-divider")).toBeNull();
  expect(localStorage.getItem(VISIT_KEY)).toBeNull();
  unmount();
  expect(localStorage.getItem(VISIT_KEY)).toBe("400");
});

it("records when Home is hidden and uses that timestamp on return", () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(Date, "now").mockReturnValue(200);
  localStorage.setItem("tc-news:locale", "en");
  const { queryByText, getByText } = render(<Inbox />);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(localStorage.getItem(VISIT_KEY)).toBe("200");
  expect(queryByText("New since your last visit")).toBeNull();

  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  expect(getByText("New since your last visit")).toBeTruthy();
});

it("filters all batches of new arrivals and restores the full inbox", async () => {
  localStorage.setItem("tc-news:locale", "en");
  localStorage.setItem(VISIT_KEY, "200");
  const observe = vi.fn();
  let intersect: () => void;
  vi.stubGlobal("IntersectionObserver", class {
    observe = observe;
    disconnect = vi.fn();
    constructor(callback: IntersectionObserverCallback) {
      intersect = () => callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
  });
  const newerStories = Array.from({ length: 31 }, (_, index) =>
    story(`new-${index}`, `A${index}`, 300, 100 + index),
  );
  const { container, getByRole, queryByText } = render(<Inbox stories={[oldStory, ...newerStories]} />);
  const filter = getByRole("button", { name: "New since last visit", pressed: false });
  const cards = () => Array.from(container.querySelectorAll(".feed-item-title"), (title) => title.textContent);
  expect(cards()).toHaveLength(30);
  expect(queryByText("A0")).toBeNull();

  await waitFor(() => expect(observe).toHaveBeenCalledTimes(1));
  fireEvent.click(filter);
  expect(getByRole("button", { name: "New since last visit", pressed: true })).toBe(filter);
  await waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
  act(() => intersect());
  expect(cards()).toEqual([...newerStories].reverse().map((item) => item.title));

  fireEvent.click(filter);
  expect(getByRole("button", { name: "All", pressed: true })).toBeTruthy();
  await waitFor(() => expect(observe).toHaveBeenCalledTimes(3));
  act(() => intersect());
  expect(cards()).toEqual([...newerStories].reverse().map((item) => item.title).concat(oldStory.title));
});

it("can clear the new arrivals filter when no stories match", () => {
  localStorage.setItem("tc-news:locale", "en");
  localStorage.setItem(VISIT_KEY, "300");
  const { getByRole, getByText, queryByText } = render(<Inbox />);
  const filter = getByRole("button", { name: "New since last visit" });
  fireEvent.click(filter);
  expect(getByText("Nothing matches this filter")).toBeTruthy();
  expect(queryByText(oldStory.title)).toBeNull();
  fireEvent.click(getByRole("button", { name: "Clear filter" }));
  expect(getByText(oldStory.title)).toBeTruthy();
});
