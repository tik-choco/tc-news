import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, expect, it } from "vitest";
import { LocaleProvider, translate } from "../lib/i18n";
import { loadInterests } from "../lib/interestStore";
import { ArticleCard } from "./ArticleCard";
import { FeedInbox } from "./FeedInbox";
import { FeedManageSidebar } from "./FeedManageSidebar";
import { GenerateBar } from "./GenerateBar";
import { RecommendationFeedback } from "./RecommendationFeedback";

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("lang");
});

const noop = () => {};
const feed = { id: "feed", label: "Example News", url: "https://example.test/feed", enabled: true, addedAt: 0 };
const article = {
  id: "article", title: "Local news", excerpt: "", body: "", tags: [],
  sourceLinks: [], authorDid: "", authorName: "", createdAt: 0,
};

it.each(["ja", "en", "zh"] as const)("names all rendered feed and article buttons in %s", (locale) => {
  localStorage.setItem("tc-news:locale", locale);
  loadInterests();
  const sidebarProps = {
    feeds: [feed], refreshing: false, lastRefreshedAt: null, errors: {},
    onToggleCollapsed: noop, onRefreshAll: noop, onAddFeed: noop,
    onRemoveFeed: noop, onToggleFeed: noop, onUpdateFeed: noop,
  };
  const { container, getAllByRole, getByRole } = render(
    <LocaleProvider>
      <FeedManageSidebar {...sidebarProps} collapsed={false} />
      <FeedManageSidebar {...sidebarProps} collapsed />
      <FeedInbox items={[]} hasFeeds selectedIds={new Set()}
        onToggleSelect={noop} onSelectMany={noop} onOpenItem={noop} />
      <GenerateBar selectedItems={[article]} instruction="" onInstructionChange={noop}
        disabled={false} showProgress={false} progressText="" error={null}
        onGenerate={noop} onOrchestrate={noop} onRemoveSelected={noop} onClearSelection={noop} />
      <ArticleCard article={article} />
      <RecommendationFeedback compact candidate={{
        key: "article:article", id: article.id, type: "article", title: article.title,
        summary: "", tags: [], source: "", publishedAt: 0,
      }} />
    </LocaleProvider>,
  );

  const removeFeed = translate(locale, "feed.removeFeedAria", { name: feed.label });
  const removeSelection = translate(locale, "feed.selectionRemoveAria", { title: article.title });
  expect(getByRole("button", { name: removeFeed }).title).toBe(removeFeed);
  expect(getByRole("button", { name: removeSelection }).title).toBe(removeSelection);

  const menu = container.querySelector("summary")!;
  const menuName = translate(locale, "recommendation.options");
  expect(menu.getAttribute("aria-label")).toBe(menuName);
  expect(menu.title).toBe(menuName);
  fireEvent.click(menu);
  getByRole("button", { name: translate(locale, "recommendation.less") });
  expect(getAllByRole("button", { name: /\S/ })).toEqual(getAllByRole("button"));
});
