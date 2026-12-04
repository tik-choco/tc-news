// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../lib/appSettings";
import { LocaleProvider } from "../lib/i18n";
import { emptyLlmConfig, LLM_CONFIG_KEY } from "../lib/llmConfig";
import { getSampleArticle } from "../lib/sampleArticle";
import { Onboarding } from "./Onboarding";

// Keep the wizard test independent of model discovery and the settings screen.
vi.mock("../views/SettingsView", () => ({
  ModelField: (props: { value: string }) => <input value={props.value} readOnly />,
}));
vi.mock("../lib/llm", () => ({ requestChatCompletion: vi.fn() }));

function seedConnection() {
  const config = emptyLlmConfig();
  config.providers = [{ id: "provider", label: "Local", baseUrl: "http://localhost:1234/v1", apiKey: "existing-key" }];
  config.presets = [{ id: "preset", label: "Default", providerId: "provider", model: "existing-model" }];
  config.defaultPresetId = "preset";
  localStorage.setItem(LLM_CONFIG_KEY, JSON.stringify(config));
}

function renderOnboarding(wrapper?: typeof LocaleProvider) {
  const callbacks = {
    onStartReading: vi.fn(),
    onExploreFeeds: vi.fn(),
    onReadShared: vi.fn(),
    onClose: vi.fn(),
    onSettingsChange: vi.fn(),
  };
  const view = render(<Onboarding settings={{ ...DEFAULT_APP_SETTINGS }} {...callbacks} />, { wrapper });
  return { ...view, ...callbacks };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Onboarding", () => {
  it.each(["es", "fr", "ko"])("gives every welcome button an accessible name in %s", (locale) => {
    localStorage.setItem("tc-news:locale", locale);
    const view = renderOnboarding(LocaleProvider);

    expect(document.documentElement.lang).toBe(locale);
    expect(view.getAllByRole("button", { name: /\S/ })).toEqual(view.getAllByRole("button"));
  });

  it("puts the offline sample first and gives it the primary style", () => {
    const view = renderOnboarding();
    const sample = view.getByRole("button", { name: "サンプル記事を読む（オフライン）" });
    const shared = view.getByRole("button", { name: "共有ニュースを読む（オンライン）" });
    const buttons = view.getAllByRole("button");

    expect(buttons.indexOf(sample)).toBeLessThan(buttons.indexOf(shared));
    expect(sample.classList.contains("ob-btn-accent")).toBe(true);
    expect(shared.classList.contains("ob-btn-accent")).toBe(false);
  });

  it.each([false, true])("starts reading without saving settings (existing connection: %s)", (configured) => {
    if (configured) seedConnection();
    const write = vi.spyOn(localStorage, "setItem");
    const view = renderOnboarding();

    fireEvent.click(view.getByRole("button", { name: "共有ニュースを読む（オンライン）" }));

    expect(view.onStartReading).toHaveBeenCalledOnce();
    expect(view.onClose).not.toHaveBeenCalled();
    expect(view.onSettingsChange).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("opens the bundled article offline and returns to onboarding without writing data", () => {
    const fetch = vi.fn(() => Promise.reject(new Error("Network blocked")));
    vi.stubGlobal("fetch", fetch);
    const write = vi.spyOn(localStorage, "setItem");
    const view = renderOnboarding();
    const sample = view.getByRole("button", { name: "サンプル記事を読む（オフライン）" });

    sample.focus();
    fireEvent.click(sample);

    const dialog = view.getByRole("dialog", { name: "サンプル記事" });
    const reader = within(within(dialog).getByRole("article"));
    expect(reader.getByText(/雨が降り出すと/)).toBeTruthy();
    expect(reader.queryByText(/When it started to rain/)).toBeNull();
    expect(reader.queryByText(/下起雨时/)).toBeNull();
    expect(view.getAllByRole("dialog")).toHaveLength(1);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "閉じる" }));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(view.queryByRole("article")).toBeNull();
    expect(view.getByRole("dialog", { name: "はじめてのセットアップ" })).toBeTruthy();
    expect(document.activeElement).toBe(view.getByRole("button", { name: "サンプル記事を読む（オフライン）" }));
    expect(fetch).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(view.onStartReading).not.toHaveBeenCalled();
    expect(view.onClose).not.toHaveBeenCalled();
    expect(view.onSettingsChange).not.toHaveBeenCalled();
  });

  it.each([
    ["ja", "サンプル記事を読む（オフライン）", "RSSフィードを探す"],
    ["en", "Read a sample article (offline)", "Explore RSS feeds"],
    ["zh", "阅读示例文章（可离线）", "探索 RSS 订阅源"],
  ])("opens RSS setup from the offline sample without saving settings in %s", (locale, sampleName, actionName) => {
    localStorage.setItem("tc-news:locale", locale);
    const fetch = vi.fn(() => Promise.reject(new Error("Network blocked")));
    vi.stubGlobal("fetch", fetch);
    const write = vi.spyOn(localStorage, "setItem");
    const view = renderOnboarding(LocaleProvider);

    fireEvent.click(view.getByRole("button", { name: sampleName }));
    const dialog = view.getByRole("dialog", { name: getSampleArticle(locale).title });
    fireEvent.click(within(dialog).getByRole("button", { name: actionName }));

    expect(view.onExploreFeeds).toHaveBeenCalledOnce();
    expect(view.onClose).not.toHaveBeenCalled();
    expect(view.onSettingsChange).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reopens existing connection values and allows closing without saving edits", () => {
    seedConnection();
    const write = vi.spyOn(localStorage, "setItem");
    const view = renderOnboarding();

    fireEvent.click(view.getByRole("button", { name: "記事作成を設定" }));
    const baseUrl = view.getByDisplayValue("http://localhost:1234/v1");
    expect(view.getByDisplayValue("existing-key")).toBeTruthy();
    expect(view.getByDisplayValue("existing-model")).toBeTruthy();
    fireEvent.input(baseUrl, { target: { value: "http://localhost:5678/v1" } });
    fireEvent.click(view.getByRole("button", { name: "閉じる" }));

    expect(view.onClose).toHaveBeenCalledOnce();
    expect(view.onStartReading).not.toHaveBeenCalled();
    expect(view.onSettingsChange).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("finishes optional setup through the close callback while preserving app preferences", () => {
    const view = renderOnboarding();

    fireEvent.click(view.getByRole("button", { name: "記事作成を設定" }));
    fireEvent.click(view.getByRole("button", { name: "保存して次へ" }));
    fireEvent.input(view.getByPlaceholderText("例: ふくろう"), { target: { value: " Reader " } });
    fireEvent.click(view.getByRole("button", { name: "次へ" }));
    fireEvent.click(view.getByRole("button", { name: "完了" }));

    expect(view.onSettingsChange).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_APP_SETTINGS, userName: "Reader" });
    expect(view.onClose).toHaveBeenCalledOnce();
    expect(view.onStartReading).not.toHaveBeenCalled();
    expect(localStorage.getItem(LLM_CONFIG_KEY)).toBeNull();
  });
});
