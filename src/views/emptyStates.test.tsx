import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedInbox } from "../components/FeedInbox";
import { DEFAULT_APP_SETTINGS } from "../lib/appSettings";
import { loadFeeds, saveFeeds } from "../lib/feedStore";
import { resetKvStoreForTests } from "../lib/kvStore";
import { SAMPLE_ARTICLE } from "../lib/sampleArticle";
import { LocaleProvider } from "../lib/i18n";
import { en, ja } from "../lib/i18n/messages";
import { zh } from "../lib/i18n/locales/zh";
import type { FeedItem, NewsArticle } from "../types";
import { FeedView } from "./FeedView";
import { ProgramView } from "./ProgramView";
import { SharedView } from "./SharedView";

vi.mock("../lib/feedClassify", () => ({ classifyFeedItems: async () => new Map() }));
vi.mock("../lib/linkPreview", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/linkPreview")>(),
  mediaPreviewsEnabled: () => false,
}));

const feedProps = {
  settings: DEFAULT_APP_SETTINGS,
  authorDid: "",
  authorName: "",
  articles: [],
  globalArticles: [],
  globalConnected: false,
  onOpenGlobal: vi.fn(),
  onReadShared: vi.fn(),
  sharedPrograms: [],
  onOpenProgram: vi.fn(),
  onArticleGenerated: vi.fn(),
  onShareToRoom: vi.fn(),
  onShareToChat: vi.fn(),
  onDeleteArticle: vi.fn(),
  onArticleUpdated: vi.fn(),
  onTranslate: vi.fn(),
  chatRoomId: "",
};

const receivedArticle: NewsArticle = {
  id: "received", title: "Received story", excerpt: "", body: "", tags: [], sourceLinks: [],
  authorDid: "did:example:author", authorName: "Editor", createdAt: 0,
};

function feedItem(id: string, category: string): FeedItem {
  return {
    id, feedId: "feed", feedLabel: "Feed", title: `Headline ${id}`,
    link: `https://${id}.example.com/story`, summary: "", publishedAt: 0, fetchedAt: 0, category,
  };
}

const sharedProps = {
  roomId: "",
  roomArticles: [],
  roomConnected: false,
  roomPeers: 0,
  globalArticles: [],
  globalConnected: false,
  globalPeers: 0,
  chatRoomId: "",
  myDid: "",
  sharedPrograms: [],
  roomSharedFeeds: [],
  globalSharedFeeds: [],
  onOpenRoomSettings: vi.fn(),
  onOpenProgram: vi.fn(),
  onSaveToArticles: vi.fn(),
  onForwardToGlobal: vi.fn(),
  onTranslate: vi.fn(),
  onReact: vi.fn(),
  onView: vi.fn(),
  onShareFeed: vi.fn(),
};

const programProps = {
  articles: [],
  myDid: "",
  sharedPrograms: [],
  rubyEnabled: false,
  onOpenHome: vi.fn(),
  onShareProgram: vi.fn(),
  onShareProgramTranslation: vi.fn(),
  onReactToProgram: vi.fn(),
  onViewProgram: vi.fn(),
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  resetKvStoreForTests();
  vi.unstubAllGlobals();
});

const sampleLabels = new Map([
  ["ja", "サンプル記事を読む"],
  ["en", "Read a sample article"],
  ["zh", "阅读示例文章"],
]);

const starterLabels = {
  ja: ["NHKニュースを追加", "BBCニュースを追加", "ガーディアンを追加"],
  en: ["Add NHK News", "Add BBC News", "Add The Guardian"],
  zh: ["添加NHK 新闻", "添加BBC 新闻", "添加卫报"],
};

describe.each(Object.entries({ ja, en, zh }))("%s empty states", (locale, messages) => {
  beforeEach(() => localStorage.setItem("tc-news:locale", locale));

  it("explains the shared room and opens settings", () => {
    const view = render(<LocaleProvider><SharedView {...sharedProps} /></LocaleProvider>);
    const emptyState = within(view.container.querySelector(".empty-state")!);
    const copy = messages.shared;

    expect(view.container.querySelector(".empty-state-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(emptyState.getByRole("heading", { name: copy.emptyTitle, level: 2 })).toBeTruthy();
    expect(emptyState.getByText(`${copy.roomExplanation} ${copy.emptyDescWaiting}`)).toBeTruthy();
    fireEvent.click(emptyState.getByRole("button", { name: copy.openRoomSettings }));
    expect(sharedProps.onOpenRoomSettings).toHaveBeenCalledOnce();
  });

  it("explains why there is no program and opens Home to generate an article", () => {
    const view = render(<LocaleProvider><ProgramView {...programProps} /></LocaleProvider>);
    const emptyState = within(view.container.querySelector(".empty-state")!);
    const copy = messages.program;

    expect(emptyState.getByRole("heading", { name: copy.emptyTitle, level: 2 })).toBeTruthy();
    expect(emptyState.getByText(copy.articlesEmpty)).toBeTruthy();
    fireEvent.click(emptyState.getByRole("button", { name: copy.openHome }));
    expect(programProps.onOpenHome).toHaveBeenCalledOnce();
  });

  it.each([false, true])("opens the offline sample from Home (received articles: %s)", async (hasReceived) => {
    const fetch = vi.fn(() => Promise.reject(new Error("Network blocked")));
    vi.stubGlobal("fetch", fetch);
    const view = render(<LocaleProvider><FeedView {...feedProps} globalArticles={hasReceived ? [receivedArticle] : []} /></LocaleProvider>);
    const sample = view.getByRole("button", { name: sampleLabels.get(locale)! });
    fireEvent.click(sample);

    const dialog = view.getByRole("dialog", { name: SAMPLE_ARTICLE.title });
    expect(within(dialog).getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
    const close = within(dialog).getByRole("button", { name: messages.common.close });
    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.click(close);
    expect(view.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(sample);
    expect(fetch).not.toHaveBeenCalled();

    if (!hasReceived) {
      const intro = view.getByText(messages.feed.starterIntro);
      expect(intro.textContent).toContain("TC News");
      expect(view.container.textContent).not.toContain("tc-news");
      fireEvent.click(view.getByRole("link", { name: messages.feed.starterOwn }));
      const field = view.getByPlaceholderText(messages.feed.urlPlaceholder);
      await waitFor(() => expect(document.activeElement).toBe(field));
    }
  });

  it("shows how to add a first feed when the home inbox has no feeds", async () => {
    const view = render(<LocaleProvider><FeedView {...feedProps} globalArticles={[receivedArticle]} /></LocaleProvider>);
    const inbox = within(view.container.querySelector(".feed-inbox")!);
    const copy = messages.feed;

    expect(inbox.getByRole("heading", { name: copy.inboxNoFeedsTitle, level: 2 })).toBeTruthy();
    expect(inbox.getByText(copy.inboxNoFeedsDescription)).toBeTruthy();
    expect(inbox.queryByText(copy.inboxCaughtUpTitle)).toBeNull();
    fireEvent.click(inbox.getByRole("button", { name: copy.inboxAddFirstFeed }));
    const field = view.getByPlaceholderText(copy.urlPlaceholder);
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it.each([false, true])("adds one starter feed from Home (received articles: %s)", async (hasReceived) => {
    const url = "https://feeds.bbci.co.uk/news/rss.xml";
    const fetch = vi.fn(async (requestedUrl: string) => {
      if (requestedUrl !== url) throw new Error("Unexpected URL");
      return new Response(
        "<rss><channel><item><title>Starter headline</title>" +
        "<link>https://example.test/story</link></item></channel></rss>",
      );
    });
    vi.stubGlobal("fetch", fetch);
    const view = render(<LocaleProvider><FeedView {...feedProps} globalArticles={hasReceived ? [receivedArticle] : []} /></LocaleProvider>);
    const actions = within(view.container.querySelector(hasReceived ? ".feed-inbox .empty-state-action" : ".feed-starter-actions")!);
    const labels = starterLabels[locale as keyof typeof starterLabels];
    const buttons = labels.map((label) => actions.getByRole("button", { name: label }));
    const bbc = buttons[1] as HTMLButtonElement;
    await waitFor(() => expect(bbc.disabled).toBe(false));
    expect(loadFeeds()).toHaveLength(0);

    fireEvent.click(bbc);

    expect(loadFeeds()).toEqual([expect.objectContaining({ url, enabled: true })]);
    for (const label of labels) expect(view.queryByRole("button", { name: label })).toBeNull();
    expect(view.queryByText(messages.feed.inboxNoFeedsTitle)).toBeNull();
    expect(view.queryByText(messages.feed.starterIntro)).toBeNull();
    expect(await view.findByText("Starter headline")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(url, expect.anything());
  });

  it("tells a reader with feeds that they are caught up and offers a refresh", () => {
    saveFeeds([{ id: "saved", url: "https://example.test/feed", label: "Saved", enabled: false, addedAt: 0 }]);
    const view = render(<LocaleProvider><FeedView {...feedProps} globalArticles={[receivedArticle]} /></LocaleProvider>);
    const inbox = within(view.container.querySelector(".feed-inbox")!);
    const copy = messages.feed;

    expect(inbox.getByRole("heading", { name: copy.inboxCaughtUpTitle, level: 2 })).toBeTruthy();
    expect(inbox.getByText(copy.inboxCaughtUpDescription)).toBeTruthy();
    expect(inbox.queryByText(copy.inboxNoFeedsTitle)).toBeNull();
    expect(inbox.getByRole("button", { name: copy.refreshNow })).toBeTruthy();
    expect(view.queryByRole("button", { name: sampleLabels.get(locale)! })).toBeNull();
  });

  it("explains when the category filter hides every item and clears it", () => {
    const inboxProps = {
      hasFeeds: true,
      noFeedsAction: <button type="button">{sampleLabels.get(locale)}</button>,
      selectedIds: new Set<string>(),
      onToggleSelect: vi.fn(), onSelectMany: vi.fn(), onOpenItem: vi.fn(),
    };
    const view = render(<LocaleProvider><FeedInbox {...inboxProps} items={[feedItem("tech", "tech"), feedItem("biz", "business")]} /></LocaleProvider>);
    fireEvent.click(view.getByRole("button", { name: messages.common.categoryTech }));
    // A refresh drops the only item in the chosen category.
    view.rerender(<LocaleProvider><FeedInbox {...inboxProps} items={[feedItem("biz", "business")]} /></LocaleProvider>);
    const emptyState = within(view.container.querySelector(".empty-state")!);
    const copy = messages.feed;

    expect(emptyState.getByRole("heading", { name: copy.inboxFilterEmptyTitle, level: 2 })).toBeTruthy();
    expect(emptyState.getByText(copy.inboxFilterEmptyDescription)).toBeTruthy();
    expect(view.queryByRole("button", { name: sampleLabels.get(locale)! })).toBeNull();
    fireEvent.click(emptyState.getByRole("button", { name: copy.inboxClearFilter }));
    expect(view.container.querySelector(".empty-state")).toBeNull();
    expect(view.getByText("Headline biz")).toBeTruthy();
  });
});

it.each([
  [0, ja.shared.emptyDescNoPeers],
  [1, ja.shared.emptyDescConnected],
])("explains the empty sharing room with %i other participants", (roomPeers, description) => {
  const view = render(<SharedView {...sharedProps} roomId="reading-room" roomConnected roomPeers={roomPeers} />);
  expect(view.getByText(`${ja.shared.roomExplanation} ${description}`)).toBeTruthy();
});

it("lets users return from an empty global list to their room", () => {
  const view = render(<SharedView {...sharedProps} />);
  fireEvent.click(view.getByRole("tab", { name: ja.shared.sourceGlobal }));
  const emptyState = within(view.container.querySelector(".empty-state")!);
  expect(emptyState.getByRole("heading", { name: ja.shared.globalEmptyTitle, level: 2 })).toBeTruthy();
  expect(emptyState.getByText(ja.shared.globalEmptyDesc)).toBeTruthy();
  fireEvent.click(emptyState.getByRole("button", { name: ja.shared.sourceRoom }));
  expect(view.getByRole("heading", { name: ja.shared.emptyTitle, level: 2 })).toBeTruthy();
});

it("focuses the article picker when an article is available for a program", () => {
  const article: NewsArticle = {
    id: "story", title: "Story", excerpt: "", body: "", tags: [], sourceLinks: [],
    authorDid: "", authorName: "", createdAt: 0,
  };
  const view = render(<ProgramView {...programProps} articles={[article]} />);

  fireEvent.click(view.getByRole("button", { name: ja.program.chooseArticles }));
  expect(document.activeElement).toBe(view.getByRole("checkbox", { name: /Story/ }));
});
