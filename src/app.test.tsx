import { cleanup, fireEvent, render, within } from "@testing-library/preact";
import axe from "axe-core";
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";
import { useNewsRoom } from "./hooks/useNewsRoom";
import { sharedArticleUrl } from "./lib/hashRoute";
import { loadAppSettings } from "./lib/appSettings";
import { GLOBAL_ARTICLES_ROOM_ID } from "./lib/newsWire";
import { saveSharedArticle, upsertMyArticle } from "./lib/articleStore";
import { LocaleProvider } from "./lib/i18n";
import { en, ja } from "./lib/i18n/messages";
import { zh } from "./lib/i18n/locales/zh";
import { resetKvStoreForTests } from "./lib/kvStore";
import { isOnboardingDone } from "./lib/onboarding";
import { SAMPLE_ARTICLE } from "./lib/sampleArticle";
import type { NewsArticle } from "./types";

vi.mock("./hooks/useNewsRoom", () => ({ useNewsRoom: vi.fn() }));
vi.mock("./hooks/useAgentTools", () => ({
  useAgentTools: () => ({
    enabled: false, updateEnabled: vi.fn(), provider: null, status: { state: "unpaired" },
  }),
}));
vi.mock("./hooks/useNetworkProviderHost", () => ({ useNetworkProviderHost: vi.fn() }));
vi.mock("./lib/kvStore", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/kvStore")>(),
  initKvStore: vi.fn(),
}));

const sharedArticle: NewsArticle = {
  id: "received", title: "Received story", excerpt: "", body: "", tags: [], sourceLinks: [],
  authorDid: "did:example:author", authorName: "Editor", createdAt: 0,
};

function stubRoom(state: Partial<ReturnType<typeof useNewsRoom>>) {
  const retryJoin = vi.fn();
  const room = {
    sharedArticles: [], sharedPrograms: [], sharedFeeds: [], peers: 0,
    connected: false, joinFailed: false, retryJoin,
    share: vi.fn(), shareTranslation: vi.fn(), shareProgram: vi.fn(),
    shareProgramTranslation: vi.fn(), sendReaction: vi.fn(), sendView: vi.fn(), shareFeed: vi.fn(),
    ...state,
  };
  vi.mocked(useNewsRoom).mockImplementation((_roomId, _name, enabled) =>
    enabled === undefined ? room : { ...room, connected: false, joinFailed: false },
  );
  return retryJoin;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetKvStoreForTests();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each([
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
])("first-run welcome at $width × $height", ({ width, height }) => {
  const { happyDOM } = window as unknown as HappyWindow;
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  afterEach(() => happyDOM.setViewport(originalViewport));

  it.each(Object.entries({ ja, en, zh }))("passes axe checks in %s", async (locale, messages) => {
    stubRoom({});
    happyDOM.setViewport({ width, height });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", locale);
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    view.getByRole("heading", { name: messages.onboarding.welcomeTitle });
    const { violations } = await axe.run(view.container, {
      // Theme token contrast is covered separately. Rendered contrast requires a browser.
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })))
      .toEqual([]);
  });

  it.each(Object.entries({ ja, en, zh }))("opens the offline sample while Everyone connects in %s", (locale, messages) => {
    stubRoom({});
    happyDOM.setViewport({ width, height });
    const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
    vi.stubGlobal("fetch", fetch);
    localStorage.setItem("tc-news:locale", locale);
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    fireEvent.click(view.getByRole("button", { name: messages.onboarding.welcomeReadShared }));
    fireEvent.click(view.getByRole("button", { name: messages.shared.tabLabel }));
    expect(view.getByRole("status").textContent).toBe(messages.mcp.connecting);
    expect(view.queryByText(messages.shared.joinFailed)).toBeNull();
    expect(view.queryByRole("button", { name: messages.feed.starterRetry })).toBeNull();

    fireEvent.click(view.getByRole("link", { name: messages.onboarding.readSample }));
    const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
    expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(Object.entries({ ja, en, zh }))("leads with the offline sample when the room fails in %s", (locale, messages) => {
    stubRoom({});
    happyDOM.setViewport({ width, height });
    const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
    vi.stubGlobal("fetch", fetch);
    localStorage.setItem("tc-news:locale", locale);
    const view = render(<LocaleProvider><App /></LocaleProvider>);
    const welcome = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));

    // Both labels are present, distinct and name their connectivity.
    const sampleLabel = messages.onboarding.welcomeReadSample;
    const sharedLabel = messages.onboarding.welcomeReadShared;
    expect(sampleLabel.trim()).not.toBe("");
    expect(sharedLabel.trim()).not.toBe("");
    expect(sampleLabel).not.toBe(sharedLabel);
    const sample = welcome.getByRole("button", { name: sampleLabel });
    const shared = welcome.getByRole("button", { name: sharedLabel });

    const status = welcome.getByRole("status");
    expect(status.textContent).toBe("");
    stubRoom({ joinFailed: true });
    view.rerender(<LocaleProvider><App /></LocaleProvider>);
    expect(status.textContent).toBe(messages.shared.joinFailed);
    expect(shared.getAttribute("aria-describedby")).toBe(status.id);

    // Keyboard order follows DOM order when no positive tabindex is set.
    const focusable = welcome.getAllByRole("button");
    expect(focusable.every((button) => button.tabIndex === 0)).toBe(true);
    expect(focusable.indexOf(sample)).toBeGreaterThanOrEqual(0);
    expect(focusable.indexOf(sample)).toBeLessThan(focusable.indexOf(shared));
    expect(focusable.filter((button) => button.classList.contains("ob-btn-accent"))).toEqual([sample]);

    sample.focus();
    fireEvent.click(sample);
    const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
    expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
    fireEvent.click(reader.getByRole("button", { name: messages.onboarding.close }));
    const reopened = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));
    expect(document.activeElement).toBe(reopened.getByRole("button", { name: sampleLabel }));
    expect(fetch).not.toHaveBeenCalled();

    stubRoom({ connected: true });
    view.rerender(<LocaleProvider><App /></LocaleProvider>);
    expect(reopened.getByRole("status").textContent).toBe("");
    expect(reopened.getByRole("button", { name: sharedLabel }).hasAttribute("aria-describedby")).toBe(false);

    stubRoom({ joinFailed: true });
    view.rerender(<LocaleProvider><App /></LocaleProvider>);
    fireEvent.click(reopened.getByRole("button", { name: sharedLabel }));
    expect(view.queryByRole("dialog", { name: messages.onboarding.dialogAria })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: messages.shared.tabLabel }));
    expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
    expect(view.getByRole("button", { name: messages.feed.starterRetry })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

const feedItem = {
  id: "feed-item", feedId: "feed", feedLabel: "Example Feed", title: "Feed story",
  link: "https://example.com/story", summary: "A short summary.", publishedAt: 1, fetchedAt: 1,
};

describe.each([
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
])("main tabs at $width × $height", ({ width, height }) => {
  const { happyDOM } = window as unknown as HappyWindow;
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  afterEach(() => happyDOM.setViewport(originalViewport));

  it("passes axe checks on Home with starter feeds", async () => {
    stubRoom({ connected: true, sharedArticles: [sharedArticle] });
    happyDOM.setViewport({ width, height });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", "en");
    localStorage.setItem("tc-news:onboarding-done", "1");
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    await view.findByRole("button", { name: "Add BBC News" });
    const { violations } = await axe.run(view.container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })))
      .toEqual([]);
  });

  it.each<[string, () => void, (view: ReturnType<typeof render>) => unknown]>([
    ["feed", () => {
      localStorage.setItem("tc-news:feeds", JSON.stringify([
        { id: "feed", url: "https://example.com/feed.xml", label: "Example Feed", enabled: true, addedAt: 1 },
      ]));
      localStorage.setItem("tc-news:feed-items", JSON.stringify([feedItem]));
    }, (view) => view.findAllByText(feedItem.title)],
    ["shared", () => {}, (view) => view.findAllByText(sharedArticle.title)],
    ["program", () => {}, (view) => view.getByRole("heading", { name: en.program.createHeading })],
    ["settings", () => {}, (view) => view.getByRole("heading", { name: en.settings.title })],
  ])("passes axe checks on the %s tab", async (tab, seed, ready) => {
    stubRoom({ connected: true, sharedArticles: [sharedArticle] });
    happyDOM.setViewport({ width, height });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", "en");
    localStorage.setItem("tc-news:onboarding-done", "1");
    seed();
    history.replaceState(null, "", `/#/${tab}`);
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    await ready(view);
    expect(view.queryByRole("dialog", { name: en.onboarding.dialogAria })).toBeNull();
    const { violations } = await axe.run(view.container, {
      // Theme token contrast is covered separately. Rendered contrast requires a browser.
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })))
      .toEqual([]);
  });
});

it.each(Object.entries({ ja, en, zh }))("links to the other TC apps from Settings (%s)", (locale, messages) => {
  stubRoom({ connected: true });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
  localStorage.setItem("tc-news:locale", locale);
  localStorage.setItem("tc-news:onboarding-done", "1");
  history.replaceState(null, "", "/#/settings");
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  view.getByRole("heading", { name: messages.settings.otherAppsHeading });
  const apps = within(view.getByRole("list", { name: messages.settings.otherAppsHeading }));
  for (const [name, path, description] of [
    ["TC Chat", "tc-chat", messages.settings.otherAppsChatDesc],
    ["TC Note", "tc-note", messages.settings.otherAppsNoteDesc],
  ]) {
    const link = apps.getByRole("link", { name });
    expect(link.getAttribute("href")).toBe(`https://tik-choco.github.io/${path}/`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.closest("li")?.textContent).toContain(description);
  }
});

it.each(Object.entries({ en, ja, zh }))("offers offline reading and the existing reading route from welcome (%s)", (locale, messages) => {
  stubRoom({});
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);
  const view = render(<LocaleProvider><App /></LocaleProvider>);
  const home = within(view.getByRole("main"));
  const welcome = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));

  expect(home.queryAllByRole("button")).toHaveLength(0);
  expect(view.queryByRole("link", { name: messages.feed.starterOwn })).toBeNull();
  fireEvent.click(welcome.getByRole("button", { name: messages.onboarding.welcomeReadSample }));
  const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
  expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
  fireEvent.click(reader.getByRole("button", { name: messages.onboarding.close }));
  expect(view.queryByRole("dialog", { name: SAMPLE_ARTICLE.title })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();

  const reopenedWelcome = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));
  expect(reopenedWelcome.getByRole("button", { name: messages.onboarding.setupCreation })).toBeTruthy();

  fireEvent.click(reopenedWelcome.getByRole("button", { name: messages.onboarding.welcomeReadShared }));

  expect(isOnboardingDone()).toBe(true);
  expect(view.queryByRole("dialog", { name: messages.onboarding.dialogAria })).toBeNull();
  expect(home.getByRole("button", { name: messages.feed.starterAdd })).toBeTruthy();
  expect(home.getByRole("link", { name: messages.feed.starterOwn })).toBeTruthy();
});

it.each([
  ["en", en, "Explore RSS feeds"],
  ["ja", ja, "RSSフィードを探す"],
  ["zh", zh, "探索 RSS 订阅源"],
] as const)("opens and focuses Home starter feeds from the welcome sample (%s)", (locale, messages, label) => {
  stubRoom({});
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);
  history.replaceState(null, "", "/#/settings");
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  const welcome = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));
  fireEvent.click(welcome.getByRole("button", { name: messages.onboarding.welcomeReadSample }));
  const reader = view.getByRole("dialog", { name: SAMPLE_ARTICLE.title });
  fireEvent.click(within(reader).getByRole("button", { name: label }));

  expect(view.queryByRole("dialog")).toBeNull();
  expect(location.hash).toBe("#/feed");
  expect(isOnboardingDone()).toBe(true);
  const home = within(view.getByRole("main"));
  expect(document.activeElement).toBe(home.getByRole("button", { name: messages.feed.starterAdd }));
  expect(home.getByRole("link", { name: messages.feed.starterOwn })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

describe.each(["welcome", "empty Home"] as const)("reading shared news from the %s sample", (entry) => {
  it.each([
    ["ja", ja, "共有ニュースを読む（オンライン）"],
    ["en", en, "Read shared news (online)"],
    ["zh", zh, "阅读共享新闻（需联网）"],
  ] as const)("opens Everyone in %s", (locale, messages, label) => {
    const failed = entry === "empty Home";
    stubRoom(failed ? { joinFailed: true } : { connected: true, sharedArticles: [sharedArticle] });
    const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
    vi.stubGlobal("fetch", fetch);
    localStorage.setItem("tc-news:locale", locale);
    if (failed) {
      localStorage.setItem("tc-news:onboarding-done", "1");
    } else {
      history.replaceState(null, "", "/#/settings");
    }
    const view = render(<LocaleProvider><App /></LocaleProvider>);
    const sampleLabel = failed ? messages.onboarding.readSample : messages.onboarding.welcomeReadSample;

    fireEvent.click(view.getByRole("button", { name: sampleLabel }));
    const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
    fireEvent.click(reader.getByRole("button", { name: label }));

    expect(view.queryByRole("dialog")).toBeNull();
    expect(isOnboardingDone()).toBe(true);
    expect(location.hash).toBe("#/shared");
    expect(view.getByRole("button", { name: messages.shared.tabLabel }).getAttribute("aria-current")).toBe("page");
    if (failed) {
      expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
      expect(view.getByRole("button", { name: messages.feed.starterRetry })).toBeTruthy();
      fireEvent.click(view.getByRole("link", { name: messages.onboarding.readSample }));
      const recoveryReader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
      fireEvent.click(recoveryReader.getByRole("button", { name: label }));
      expect(view.queryByRole("dialog")).toBeNull();
      expect(view.getByRole("button", { name: messages.feed.starterRetry })).toBeTruthy();
    } else {
      expect(view.getByText(sharedArticle.title)).toBeTruthy();
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("empty Home at 390px", () => {
  const { happyDOM } = window as unknown as HappyWindow;
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  afterEach(() => happyDOM.setViewport(originalViewport));

  it.each([
    ["ja", "サンプル記事を読む"],
    ["en", "Read a sample article"],
    ["zh", "阅读示例文章"],
  ])("reopens the bundled sample offline after onboarding in %s", (locale, label) => {
    stubRoom({ connected: false, joinFailed: true });
    happyDOM.setViewport({ width: 390, height: 844 });
    const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
    vi.stubGlobal("fetch", fetch);
    localStorage.setItem("tc-news:locale", locale);
    localStorage.setItem("tc-news:onboarding-done", "1");
    const view = render(<LocaleProvider><App /></LocaleProvider>);
    const action = within(view.getByRole("main")).getByRole("button", { name: label });

    expect(view.queryByRole("dialog")).toBeNull();
    action.focus();
    expect(document.activeElement).toBe(action);
    // Happy DOM does not synthesize the click from native keyboard activation.
    fireEvent.click(action, { detail: 0 });
    const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
    expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(view.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(action);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("keeps the existing actions in an ordinary article reader", async () => {
  stubRoom({});
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
  localStorage.setItem("tc-news:locale", "en");
  localStorage.setItem("tc-news:onboarding-done", "1");
  upsertMyArticle(sharedArticle);
  history.replaceState(null, "", `/#/feed/${sharedArticle.id}`);
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  const reader = within(await view.findByRole("dialog", { name: sharedArticle.title }));
  expect(reader.queryByRole("button", { name: en.onboarding.exploreFeeds })).toBeNull();
  expect(reader.queryByRole("button", { name: en.onboarding.welcomeReadShared })).toBeNull();
  expect(reader.getByRole("button", { name: en.articles.shareToRoom })).toBeTruthy();
  expect(reader.getByRole("button", { name: en.articles.shareToChat })).toBeTruthy();
  expect(reader.getByRole("button", { name: en.common.delete })).toBeTruthy();
});

it.each(Object.entries({ en, ja, zh }))("offers offline reading and retry in Everyone (%s)", (locale, messages) => {
  const { happyDOM } = window as unknown as HappyWindow;
  const originalViewport = { width: window.innerWidth, height: window.innerHeight };
  happyDOM.setViewport({ width: 390, height: 844 });
  const room = { joinFailed: true, connected: false, sharedArticles: [] as NewsArticle[] };
  const retryJoin = vi.fn(() => { room.joinFailed = false; });
  stubRoom({ ...room, retryJoin });
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  fireEvent.click(view.getByRole("button", { name: messages.onboarding.welcomeReadShared }));
  fireEvent.click(view.getByRole("button", { name: messages.shared.tabLabel }));
  const status = view.getByRole("status");
  const retryButton = () => view.getByRole("button", { name: messages.feed.starterRetry });
  const updateRoom = () => {
    stubRoom({ ...room, retryJoin });
    view.rerender(<LocaleProvider><App /></LocaleProvider>);
  };
  const startRetry = () => {
    fireEvent.click(retryButton());
    updateRoom();
    expect(view.getByRole("status")).toBe(status);
    expect(status.textContent).toBe(messages.mcp.connecting);
    expect(view.queryByRole("button", { name: messages.feed.starterRetry })).toBeNull();
  };

  try {
    expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
    startRetry();
    expect(retryJoin).toHaveBeenCalledOnce();

    room.joinFailed = true;
    updateRoom();
    expect(status.textContent).toBe(messages.shared.disconnected);
    expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
    fireEvent.click(view.getByRole("link", { name: messages.onboarding.readSample }));
    const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
    expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
    fireEvent.click(reader.getByRole("button", { name: messages.onboarding.close }));

    startRetry();
    expect(retryJoin).toHaveBeenCalledTimes(2);
    room.connected = true;
    room.sharedArticles = [sharedArticle];
    updateRoom();
    expect(status.textContent).toBe(messages.shared.connected);
    expect(view.queryByText(messages.shared.joinFailed)).toBeNull();
    expect(view.queryByRole("button", { name: messages.feed.starterRetry })).toBeNull();
    expect(view.getByText(sharedArticle.title)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    happyDOM.setViewport(originalViewport);
  }
});

it.each([
  ["ja", ja, "この端末に保存済み"],
  ["en", en, "Saved on this device"],
  ["zh", zh, "已保存在此设备上"],
] as const)("keeps saved stories readable in Everyone during a failed join (%s)", (locale, messages, savedLabel) => {
  const retryJoin = stubRoom({ joinFailed: true });
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);
  localStorage.setItem("tc-news:onboarding-done", "1");
  history.replaceState(null, "", "/#/shared");
  const article = { ...sharedArticle, body: "The library is open again." };
  expect(saveSharedArticle(article, loadAppSettings().roomId)).toBe(true);
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  expect(view.getByText(savedLabel)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: messages.feed.starterRetry }));
  expect(retryJoin).toHaveBeenCalledOnce();

  stubRoom({});
  view.rerender(<LocaleProvider><App /></LocaleProvider>);
  fireEvent.click(view.getByRole("button", { name: new RegExp(article.title) }));
  expect(view.getByText(article.body)).toBeTruthy();
  expect(view.getAllByText(savedLabel)).toHaveLength(2);

  fireEvent.click(view.getByRole("button", { name: messages.shared.backToList }));
  stubRoom({ sharedArticles: [article] });
  view.rerender(<LocaleProvider><App /></LocaleProvider>);
  expect(view.getAllByText(article.title)).toHaveLength(1);
  expect(view.getByText(savedLabel)).toBeTruthy();

  stubRoom({ connected: true, sharedArticles: [article] });
  view.rerender(<LocaleProvider><App /></LocaleProvider>);
  expect(view.getAllByText(article.title)).toHaveLength(1);
  expect(view.queryByText(savedLabel)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each<[Partial<ReturnType<typeof useNewsRoom>>, string]>([
  [{ sharedArticles: [sharedArticle] }, sharedArticle.title],
  [{ connected: true }, en.shared.emptyTitle],
  [{ connected: true, sharedArticles: [sharedArticle] }, sharedArticle.title],
])("shows the appropriate Everyone content for %j", (state, label) => {
  stubRoom(state);
  localStorage.setItem("tc-news:locale", "en");
  history.replaceState(null, "", "/#/shared");
  const view = render(<LocaleProvider><App /></LocaleProvider>);
  expect(view.getByText(label)).toBeTruthy();
  expect(view.queryByText(en.shared.joinFailed)).toBeNull();
  expect(view.queryByRole("button", { name: en.feed.starterRetry })).toBeNull();
  expect(view.queryByRole("link", { name: en.onboarding.readSample })).toBeNull();
});

describe("new since the last visit", () => {
  function seedFeed(lastVisitAt: number | null) {
    localStorage.setItem("tc-news:onboarding-done", "1");
    localStorage.setItem("tc-news:feeds", JSON.stringify([
      { id: "feed", url: "https://example.com/feed.xml", label: "Example Feed", enabled: true, addedAt: 1 },
    ]));
    localStorage.setItem("tc-news:feed-items", JSON.stringify([
      { ...feedItem, id: "old", title: "Old harbour reopens", link: "https://example.com/old", fetchedAt: 500 },
      { ...feedItem, id: "a", title: "Rain expected over the weekend", link: "https://example.com/a", fetchedAt: 2000 },
      { ...feedItem, id: "b", title: "Library extends opening hours", link: "https://example.com/b", fetchedAt: 2000 },
      { ...feedItem, id: "c", title: "New cycle lanes open downtown", link: "https://example.com/c", fetchedAt: 2000 },
    ]));
    if (lastVisitAt != null) localStorage.setItem("tc-news:last-home-visit", String(lastVisitAt));
  }

  afterEach(() => {
    document.title = "TC News";
  });

  it.each(Object.entries({ ja, en, zh }))("shows the count on the Home tab and in the title (%s)", async (locale, messages) => {
    stubRoom({ connected: true });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", locale);
    document.title = "TC News";
    seedFeed(1000);
    history.replaceState(null, "", "/#/program");
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    const label = messages.feed.newSinceVisitBadge.replace("{count}", "3");
    const badge = view.getByLabelText(label);
    expect(badge.textContent).toBe("3");
    expect(badge.closest("button")?.textContent).toContain(messages.feed.tabLabel);
    expect(document.title).toBe("(3) TC News");
    const { violations } = await axe.run(view.container.querySelector("nav")!, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations).toEqual([]);

    // On Home the inbox marks the new stories; the title keeps the count.
    fireEvent.click(badge.closest("button")!);
    await view.findAllByText("Rain expected over the weekend");
    expect(view.queryByLabelText(label)).toBeNull();
    expect(document.title).toBe("(3) TC News");

    // Leaving Home ends the visit, so nothing is new any more.
    const tabs = within(view.getByRole("navigation"));
    fireEvent.click(tabs.getByRole("button", { name: messages.settings.tabLabel }));
    expect(view.queryByLabelText(label)).toBeNull();
    expect(document.title).toBe("TC News");
  });

  it("offers a focusable localized Home inbox filter at 390px", async () => {
    const { happyDOM } = window as unknown as HappyWindow;
    const originalViewport = { width: window.innerWidth, height: window.innerHeight };
    stubRoom({ connected: true });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", "fr");
    seedFeed(1000);
    happyDOM.setViewport({ width: 390, height: 844 });

    try {
      const view = render(<LocaleProvider><App /></LocaleProvider>);
      const inbox = within(view.container.querySelector<HTMLElement>(".feed-inbox")!);
      const filter = await inbox.findByRole("button", {
        name: "Nouveautés depuis la dernière visite",
        pressed: false,
      });
      filter.focus();
      expect(document.activeElement).toBe(filter);
      expect(filter).toBeInstanceOf(HTMLButtonElement);
      fireEvent.click(filter);
      expect(inbox.queryByText("Old harbour reopens")).toBeNull();
      expect(inbox.getByText("Rain expected over the weekend")).toBeTruthy();
      fireEvent.click(filter);
      expect(inbox.getByText("Old harbour reopens")).toBeTruthy();
    } finally {
      happyDOM.setViewport(originalViewport);
    }
  });

  it.each(Object.entries({ ja, en, zh }))("shows no badge or title count when nothing is new (%s)", (locale, messages) => {
    stubRoom({ connected: true });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    localStorage.setItem("tc-news:locale", locale);
    document.title = "TC News";
    seedFeed(5000);
    history.replaceState(null, "", "/#/program");
    const view = render(<LocaleProvider><App /></LocaleProvider>);

    const homeTab = within(view.getByRole("navigation")).getByRole("button", { name: messages.feed.tabLabel });
    expect(homeTab.querySelector(".tab-badge")).toBeNull();
    expect(view.queryByLabelText(messages.feed.newSinceVisitBadge.replace("{count}", "0"))).toBeNull();
    expect(document.title).toBe("TC News");
  });
});

describe("automatic room recovery", () => {
  function renderRecovery(state: Partial<ReturnType<typeof useNewsRoom>>) {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const retryJoin = stubRoom(state);
    return { ...render(<LocaleProvider><App /></LocaleProvider>), retryJoin, visibility };
  }

  it("backs off after coming online and caps the delay at 30 seconds", () => {
    const { retryJoin, visibility } = renderRecovery({ joinFailed: true });
    vi.advanceTimersByTime(30_000);
    expect(retryJoin).not.toHaveBeenCalled();

    fireEvent(window, new Event("online"));
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    for (const [index, delay] of [1, 2, 4, 8, 16, 30, 30].entries()) {
      vi.advanceTimersByTime(delay * 1_000 - 1);
      expect(retryJoin).toHaveBeenCalledTimes(index);
      vi.advanceTimersByTime(1);
      expect(retryJoin).toHaveBeenCalledTimes(index + 1);
    }
  });

  it("starts recovery when visible and cancels the pending timer on unmount", () => {
    const { retryJoin, unmount, visibility } = renderRecovery({ joinFailed: true });
    fireEvent(document, new Event("visibilitychange"));
    vi.advanceTimersByTime(1_000);
    expect(retryJoin).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    vi.advanceTimersByTime(1_000);
    expect(retryJoin).toHaveBeenCalledOnce();

    unmount();
    fireEvent(window, new Event("online"));
    vi.advanceTimersByTime(30_000);
    expect(retryJoin).toHaveBeenCalledOnce();
  });

  it("cancels recovery when connected and ignores later events", () => {
    const { rerender, retryJoin, visibility } = renderRecovery({ joinFailed: true });
    fireEvent(window, new Event("online"));

    const connectedRetry = stubRoom({ connected: true, joinFailed: true });
    rerender(<LocaleProvider><App /></LocaleProvider>);
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("online"));
    vi.advanceTimersByTime(30_000);
    expect(retryJoin).not.toHaveBeenCalled();
    expect(connectedRetry).not.toHaveBeenCalled();
  });
});

it.each(["linked room", GLOBAL_ARTICLES_ROOM_ID])("opens a copied article link for %s", async (room) => {
  const originalRoom = loadAppSettings().roomId;
  localStorage.setItem("tc-news:locale", "en");
  localStorage.setItem("tc-news:onboarding-done", "1");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
  stubRoom({ connected: true, sharedArticles: [sharedArticle] });
  const mockRoom = vi.mocked(useNewsRoom);
  const base = mockRoom.getMockImplementation()!;
  mockRoom.mockImplementation((roomId, name, enabled) => ({
    ...base(roomId, name, enabled),
    connected: true,
    sharedArticles: roomId === room ? [sharedArticle] : [],
  }));
  history.replaceState(null, "", sharedArticleUrl(sharedArticle.id, room));

  const view = render(<LocaleProvider><App /></LocaleProvider>);

  expect(await view.findByRole("heading", { name: sharedArticle.title, level: 1 })).toBeTruthy();
  expect(view.getByRole("button", { name: en.articles.copyLink })).toBeTruthy();
  expect(loadAppSettings().roomId).toBe(room === GLOBAL_ARTICLES_ROOM_ID ? originalRoom : room);
});
