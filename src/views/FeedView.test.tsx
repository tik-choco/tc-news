import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../lib/appSettings";
import { loadFeeds, saveFeeds } from "../lib/feedStore";
import type { NewsArticle } from "../types";
import { FeedView } from "./FeedView";

vi.mock("../lib/feedClassify", () => ({ classifyFeedItems: async () => new Map() }));
vi.mock("../lib/linkPreview", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/linkPreview")>(),
  mediaPreviewsEnabled: () => false,
}));

const props = {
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

const addLabel = "おすすめのフィードを追加";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("starter feeds on Home", () => {
  it("offers one-click setup and opens the existing feed settings", async () => {
    const view = render(<FeedView {...props} />);
    expect(view.getByRole("button", { name: addLabel })).toBeTruthy();
    expect(loadFeeds()).toHaveLength(0);
    fireEvent.click(view.getByRole("link", { name: "自分でフィードを追加" }));
    const field = view.getByPlaceholderText("フィードURL(https://...)");
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it("hides setup when a feed or a received or generated article exists", () => {
    const article: NewsArticle = {
      id: "story", title: "Shared story", excerpt: "", body: "", tags: [], sourceLinks: [],
      authorDid: "did:example:author", authorName: "Editor", createdAt: 0,
    };
    const view = render(<FeedView {...props} globalArticles={[article]} />);
    expect(view.queryByRole("button", { name: addLabel })).toBeNull();
    view.rerender(<FeedView {...props} articles={[article]} />);
    expect(view.queryByRole("button", { name: addLabel })).toBeNull();
    view.unmount();

    saveFeeds([{ id: "saved", url: "https://example.test/feed", label: "Saved", enabled: false, addedAt: 0 }]);
    const withFeed = render(<FeedView {...props} />);
    expect(withFeed.queryByRole("button", { name: addLabel })).toBeNull();
  });

  it("registers each feed once, shows loading, and retries collection after proxy failure", async () => {
    let proxyAvailable = false;
    const proxy = DEFAULT_APP_SETTINGS.corsProxy;
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.startsWith(proxy)) throw new TypeError("Direct fetch blocked");
      if (!proxyAvailable) return new Response("", { status: 401 });
      const source = loadFeeds().find((feed) => proxy + encodeURIComponent(feed.url) === url);
      if (!source) throw new Error("Unexpected feed URL");
      return new Response(
        `<rss><channel><item><title>Headline from ${source.label}</title>
        <guid>${source.id}</guid><link>${source.url}</link></item></channel></rss>`,
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<FeedView {...props} />);
    const add = view.getByRole("button", { name: addLabel });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
    fireEvent.click(add);
    const registered = loadFeeds();
    expect(registered).toHaveLength(3);
    expect(new Set(registered.map((feed) => feed.url)).size).toBe(3);
    expect(view.queryByRole("button", { name: addLabel })).toBeNull();
    expect(view.getByRole("status").textContent).toContain("ニュースを取得しています");
    const retry = await view.findByRole("button", { name: "再試行" });
    expect(view.getByRole("status").textContent).toContain("ニュースを取得できませんでした");
    for (const feed of registered) {
      expect(fetchMock).toHaveBeenCalledWith(proxy + encodeURIComponent(feed.url), expect.anything());
    }

    proxyAvailable = true;
    fireEvent.click(retry);
    for (const feed of registered) await view.findByText(`Headline from ${feed.label}`);
    expect(view.queryByRole("button", { name: "再試行" })).toBeNull();
    expect(loadFeeds()).toEqual(registered);

    act(() => {
      saveFeeds([]);
      window.dispatchEvent(new Event("tc-news:feeds-updated"));
    });
    expect(loadFeeds()).toHaveLength(0);
  });
});
