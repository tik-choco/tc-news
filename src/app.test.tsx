import { cleanup, fireEvent, render, within } from "@testing-library/preact";
import axe from "axe-core";
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";
import { useNewsRoom } from "./hooks/useNewsRoom";
import { LocaleProvider } from "./lib/i18n";
import { en, ja } from "./lib/i18n/messages";
import { zh } from "./lib/i18n/locales/zh";
import { isOnboardingDone } from "./lib/onboarding";
import { SAMPLE_ARTICLE } from "./lib/sampleArticle";
import type { NewsArticle } from "./types";

vi.mock("./hooks/useNewsRoom", () => ({ useNewsRoom: vi.fn() }));
vi.mock("./hooks/useAgentTools", () => ({ useAgentTools: vi.fn() }));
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
  vi.mocked(useNewsRoom).mockReturnValue({
    sharedArticles: [], sharedPrograms: [], sharedFeeds: [], peers: 0,
    connected: false, joinFailed: false, retryJoin,
    share: vi.fn(), shareTranslation: vi.fn(), shareProgram: vi.fn(),
    shareProgramTranslation: vi.fn(), sendReaction: vi.fn(), sendView: vi.fn(), shareFeed: vi.fn(),
    ...state,
  });
  return retryJoin;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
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
      // Colour contrast requires browser rendering and is checked manually.
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })))
      .toEqual([]);
  });
});

it("shows the welcome actions before the Home empty state", () => {
  stubRoom({});
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network blocked")));
  localStorage.setItem("tc-news:locale", "en");
  const view = render(<LocaleProvider><App /></LocaleProvider>);
  const home = within(view.getByRole("main"));
  const welcome = within(view.getByRole("dialog", { name: en.onboarding.dialogAria }));

  expect(home.queryAllByRole("button")).toHaveLength(0);
  expect(view.queryByRole("link", { name: en.feed.starterOwn })).toBeNull();
  expect(welcome.getByRole("button", { name: en.onboarding.readSample })).toBeTruthy();
  expect(welcome.getByRole("button", { name: en.onboarding.setupCreation })).toBeTruthy();

  fireEvent.click(welcome.getByRole("button", { name: en.onboarding.start }));

  expect(isOnboardingDone()).toBe(true);
  expect(view.queryByRole("dialog", { name: en.onboarding.dialogAria })).toBeNull();
  expect(home.getByRole("button", { name: en.feed.starterAdd })).toBeTruthy();
  expect(home.getByRole("link", { name: en.feed.starterOwn })).toBeTruthy();
});

it.each(Object.entries({ en, ja, zh }))("offers offline reading and retry in Everyone (%s)", (locale, messages) => {
  const retryJoin = stubRoom({ joinFailed: true });
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  fireEvent.click(view.getByRole("button", { name: messages.onboarding.start }));
  fireEvent.click(view.getByRole("button", { name: messages.shared.tabLabel }));
  expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: messages.feed.starterRetry }));
  expect(retryJoin).toHaveBeenCalledOnce();

  fireEvent.click(view.getByRole("link", { name: messages.onboarding.readSample }));
  const reader = within(view.getByRole("dialog", { name: SAMPLE_ARTICLE.title }));
  expect(reader.getByRole("heading", { name: "A rainy day at the library" })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it.each<[Partial<ReturnType<typeof useNewsRoom>>, string]>([
  [{}, en.mcp.connecting],
  [{ connected: true }, en.shared.emptyTitle],
  [{ connected: true, sharedArticles: [sharedArticle] }, sharedArticle.title],
])("shows the appropriate Everyone content for %j", (state, label) => {
  stubRoom(state);
  localStorage.setItem("tc-news:locale", "en");
  history.replaceState(null, "", "/#/shared");
  const view = render(<LocaleProvider><App /></LocaleProvider>);
  expect(view.getByText(label, { exact: label !== en.mcp.connecting })).toBeTruthy();
  expect(view.queryByText(en.shared.joinFailed)).toBeNull();
  expect(view.queryByRole("button", { name: en.feed.starterRetry })).toBeNull();
  expect(view.queryByRole("link", { name: en.onboarding.readSample })).toBeNull();
});
