import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../lib/appSettings";
import { loadFeeds, saveFeeds } from "../lib/feedStore";
import { resetKvStoreForTests } from "../lib/kvStore";
import type { NewsArticle } from "../types";
import { STARTER_FEEDS } from "../lib/starterFeeds";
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

beforeEach(() => {
  localStorage.clear();
  resetKvStoreForTests();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected fetch")));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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

  it("registers each feed once, shows loading, and retries collection through the configured proxy", async () => {
    vi.stubEnv("DEV", false);
    const proxy = "https://proxy.example.com/?url=";
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.startsWith(proxy)) throw new TypeError("Direct fetch blocked");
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
    expect(registered).toHaveLength(2);
    expect(new Set(registered.map((feed) => feed.url)).size).toBe(2);
    expect(view.queryByRole("button", { name: addLabel })).toBeNull();
    expect(view.getByRole("status").textContent).toContain("ニュースを取得しています");
    const retry = await view.findByRole("button", { name: "再試行" });
    expect(view.getByRole("status").textContent).toContain("ニュースサイトに接続できませんでした");
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(registered.map((feed) => feed.url));

    view.rerender(<FeedView {...props} settings={{ ...props.settings, corsProxy: proxy }} />);
    fireEvent.click(retry);
    for (const feed of registered) await view.findByText(`Headline from ${feed.label}`);
    for (const feed of registered) {
      expect(fetchMock).toHaveBeenCalledWith(proxy + encodeURIComponent(feed.url), expect.anything());
    }
    expect(view.queryByRole("button", { name: "再試行" })).toBeNull();
    expect(loadFeeds()).toEqual(registered);

    act(() => {
      saveFeeds([]);
      window.dispatchEvent(new Event("tc-news:feeds-updated"));
    });
    expect(loadFeeds()).toHaveLength(0);
  });
});

describe("sources the browser cannot load directly", () => {
  const blocked = STARTER_FEEDS.filter((feed) => !feed.direct);

  it("links to their sites instead of offering feeds that would fail", () => {
    const view = render(<FeedView {...props} />);
    for (const { labels, site } of blocked) {
      expect(view.queryByRole("button", { name: `${labels.ja}を追加` })).toBeNull();
      const link = view.getByRole("link", { name: labels.ja });
      expect(link.getAttribute("href")).toBe(site);
      expect(link.getAttribute("target")).toBe("_blank");
    }
  });

  it("offers them as feeds once the reader configures a proxy", () => {
    const view = render(<FeedView {...props} settings={{ ...props.settings, corsProxy: "https://proxy.example.com/?url=" }} />);
    for (const { labels } of blocked) {
      expect(view.getByRole("button", { name: `${labels.ja}を追加` })).toBeTruthy();
      expect(view.queryByRole("link", { name: labels.ja })).toBeNull();
    }
  });

  it("gives an existing subscriber the site link and a source that works", async () => {
    const [dw] = STARTER_FEEDS;
    const nhk = blocked[0];
    saveFeeds([{ id: "nhk", url: nhk.url, label: "NHK", enabled: true, addedAt: 0 }]);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url !== dw.url) throw new TypeError("Failed to fetch");
      return new Response(`<rss><channel><item><title>Headline from DW</title><guid>dw-1</guid><link>${dw.site}</link></item></channel></rss>`);
    }));
    const view = render(<FeedView {...props} />);
    const link = await view.findByRole("link", { name: nhk.labels.ja });
    expect(link.getAttribute("href")).toBe(nhk.site);

    fireEvent.click(within(view.container.querySelector(".feed-main")!).getByRole("button", { name: "DWニュース（英語）を追加" }));
    await view.findByText("Headline from DW");
  });
});

describe("when starter feeds fail to load", () => {
  const startStarterFeeds = async (view: ReturnType<typeof render>, name = addLabel) => {
    const add = view.getByRole("button", { name });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(add);
  };

  it("explains why and keeps retry, the sample article and other sources within reach", async () => {
    const [dw, nasa] = STARTER_FEEDS;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url !== nasa.url) throw new TypeError("Failed to fetch");
      return new Response(
        `<rss><channel><item><title>Headline from NASA</title><guid>nasa-1</guid><link>${nasa.url}</link></item></channel></rss>`,
      );
    }));
    const view = render(<FeedView {...props} />);
    await startStarterFeeds(view, "DWニュース（英語）を追加");

    await view.findByRole("button", { name: "再試行" });
    expect(view.getByRole("status").textContent).toBe("ニュースサイトに接続できませんでした。");

    // The sample opens without any network access and closes back to the same screen.
    const sample = view.getByRole("button", { name: "サンプル記事を読む" });
    fireEvent.click(sample);
    expect(view.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(sample);

    // The feed manager accepts a URL or another recommended source.
    fireEvent.click(view.getByRole("button", { name: "別のニュースソースを選ぶ" }));
    const field = view.getByPlaceholderText("フィードURL(https://...)");
    await waitFor(() => expect(document.activeElement).toBe(field));
    const manager = within(view.getByRole("complementary"));
    fireEvent.click(manager.getByRole("button", { name: "NASA（英語）を追加" }));
    await view.findByText("Headline from NASA");
    expect(loadFeeds().map((feed) => feed.url)).toEqual([dw.url, nasa.url]);
  });

  it("keeps the options after a reload where every feed fails again", async () => {
    saveFeeds([{ id: "saved", url: "https://example.test/feed", label: "Saved", enabled: true, addedAt: 0 }]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const view = render(<FeedView {...props} />);

    await view.findByRole("button", { name: "再試行" });
    expect(view.getByRole("button", { name: "サンプル記事を読む" })).toBeTruthy();
    expect(view.getByRole("button", { name: "別のニュースソースを選ぶ" })).toBeTruthy();
  });

  it("says the reader is offline instead of blaming the news site", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      const view = render(<FeedView {...props} />);
      await startStarterFeeds(view);

      await view.findByRole("button", { name: "再試行" });
      expect(view.getByRole("status").textContent).toContain("オフラインのようです");
    } finally {
      Reflect.deleteProperty(navigator, "onLine");
    }
  });

  it("shows the stories that did load and names the sources that did not", async () => {
    const [, nasa] = STARTER_FEEDS;
    const customUrl = "https://example.test/rss.xml";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const name = url === nasa.url ? "NASA" : url === customUrl ? "Custom source" : null;
      if (!name) throw new TypeError("Failed to fetch");
      return new Response(`<rss><channel><title>${name}</title>
        <item><title>Headline from ${name}</title><guid>${url}</guid><link>${url}</link></item>
        </channel></rss>`);
    }));
    const view = render(<FeedView {...props} />);
    await startStarterFeeds(view);

    await view.findByText("Headline from NASA");
    const status = await view.findByText(/は取得できませんでした/);
    expect(status.textContent).toContain("DWニュース");
    expect(status.textContent).not.toContain("NASA");
    expect(view.getByRole("button", { name: "再試行" })).toBeTruthy();
    expect(view.getByRole("button", { name: "サンプル記事を読む" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "別のニュースソースを選ぶ" }));
    const field = view.getByPlaceholderText("フィードURL(https://...)");
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.input(field, { target: { value: customUrl } });
    fireEvent.click(within(view.getByRole("complementary")).getByRole("button", { name: "追加" }));
    await view.findByText("Headline from Custom source");
    expect(view.getByText("Headline from NASA")).toBeTruthy();
  });

  it("treats a valid starter feed with no stories as caught up", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<rss><channel><title>News</title></channel></rss>")));
    const view = render(<FeedView {...props} />);
    await startStarterFeeds(view, "DWニュース（英語）を追加");

    await waitFor(() => expect(view.queryByRole("status")).toBeNull());
    expect(view.queryByRole("button", { name: "再試行" })).toBeNull();
    expect(loadFeeds()).toHaveLength(1);
  });
});
