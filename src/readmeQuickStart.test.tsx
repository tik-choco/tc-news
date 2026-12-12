// Keeps the README reading quick starts in step with the welcome buttons, and
// proves the documented fallback opens the bundled article when the shared
// room cannot connect and the network is blocked.
import { cleanup, fireEvent, render, within } from "@testing-library/preact";
import { afterEach, expect, it, vi } from "vitest";
import readmeEn from "../README.md?raw";
import readmeJa from "../README.ja.md?raw";
import readmeZh from "../README.zh.md?raw";
import { App } from "./app";
import { useNewsRoom } from "./hooks/useNewsRoom";
import { LocaleProvider } from "./lib/i18n";
import { en, ja } from "./lib/i18n/messages";
import { zh } from "./lib/i18n/locales/zh";
import { resetKvStoreForTests } from "./lib/kvStore";
import { getSampleArticle } from "./lib/sampleArticle";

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

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetKvStoreForTests();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function quickStart(readme: string): string {
  // The quick start is the first section after the introduction.
  const section = readme.split(/^## /m)[1];
  expect(section).toBeTruthy();
  return section;
}

function boldLabels(section: string): string[] {
  return [...section.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]);
}

const cases: Array<[string, string, typeof en]> = [
  ["en", readmeEn, en],
  ["ja", readmeJa, ja],
  ["zh", readmeZh, zh],
];

it.each(cases)("README quick start (%s) names the current welcome and fallback labels", (_locale, readme, messages) => {
  const section = quickStart(readme);
  expect(boldLabels(section)).toEqual([
    messages.onboarding.welcomeReadSample,
    messages.onboarding.welcomeReadShared,
    messages.shared.tabLabel,
    messages.feed.starterRetry,
    messages.onboarding.readSample,
    messages.feed.tabLabel,
    messages.onboarding.readSample,
    messages.feed.starterAdd,
  ]);
  expect(section).toContain(messages.shared.joinFailed);
});

it.each(cases)("the documented fallback (%s) opens the bundled article when shared news fails", (locale, readme, messages) => {
  const retryJoin = vi.fn();
  const room = {
    sharedArticles: [], sharedPrograms: [], sharedFeeds: [], peers: 0,
    connected: false, joinFailed: true, retryJoin,
    share: vi.fn(), shareTranslation: vi.fn(), shareProgram: vi.fn(),
    shareProgramTranslation: vi.fn(), sendReaction: vi.fn(), sendView: vi.fn(), shareFeed: vi.fn(),
  };
  vi.mocked(useNewsRoom).mockImplementation((_roomId, _name, enabled) =>
    enabled === undefined ? room : { ...room, joinFailed: false },
  );
  const fetch = vi.fn().mockRejectedValue(new Error("Network blocked"));
  vi.stubGlobal("fetch", fetch);
  localStorage.setItem("tc-news:locale", locale);

  // Follow the guide using only the labels it names, in the order it names them.
  const [sampleLabel, sharedLabel, tabLabel, retryLabel, fallbackLabel] = boldLabels(quickStart(readme));
  const view = render(<LocaleProvider><App /></LocaleProvider>);

  const welcome = within(view.getByRole("dialog", { name: messages.onboarding.dialogAria }));
  fireEvent.click(welcome.getByRole("button", { name: sampleLabel }));
  const welcomeReader = within(view.getByRole("dialog", { name: getSampleArticle(locale).title }));
  fireEvent.click(welcomeReader.getByRole("button", { name: messages.onboarding.close }));

  fireEvent.click(view.getByRole("button", { name: sharedLabel }));
  fireEvent.click(view.getByRole("button", { name: tabLabel }));
  expect(view.getByText(messages.shared.joinFailed)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: retryLabel }));
  expect(retryJoin).toHaveBeenCalledOnce();

  fireEvent.click(view.getByRole("link", { name: fallbackLabel }));
  const reader = within(view.getByRole("dialog", { name: getSampleArticle(locale).title }));
  expect(reader.getByRole("heading", { level: 2 })).toBeTruthy();
  // No feed fetches and no article generation were needed.
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.getItem("tc-news:feeds")).toBeNull();
});
