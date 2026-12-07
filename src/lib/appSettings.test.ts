import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, loadAppSettings, saveAppSettings } from "./appSettings";

const SETTINGS_KEY = "tc-news:app-settings";

beforeEach(() => localStorage.clear());

describe("CORS proxy", () => {
  const oldDefault = "https://corsproxy.io/?url=";

  it("uses no third-party relay unless the reader enters one", () => {
    expect(DEFAULT_APP_SETTINGS.corsProxy).toBe("");
    expect(loadAppSettings().corsProxy).toBe("");
  });

  it("clears the old default from older saved settings", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ userName: "Reader", corsProxy: oldDefault }));
    expect(loadAppSettings()).toMatchObject({ userName: "Reader", corsProxy: "" });
  });

  it("keeps a custom relay in older saved settings", () => {
    const corsProxy = "https://proxy.example.com/?url=";
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ corsProxy }));
    expect(loadAppSettings().corsProxy).toBe(corsProxy);
  });

  it("keeps the old default URL if the reader explicitly sets it again", () => {
    saveAppSettings({ ...loadAppSettings(), corsProxy: oldDefault });
    expect(loadAppSettings().corsProxy).toBe(oldDefault);
  });
});

describe("article sharing preferences", () => {
  it("requires a sharing action for a fresh install, including after saving other settings", () => {
    const settings = loadAppSettings();
    expect(settings.shareMode).toBe("manual");
    expect(settings.globalShare).toBe(false);

    saveAppSettings({ ...settings, userName: "Reader" });
    expect(loadAppSettings()).toMatchObject({ userName: "Reader", shareMode: "manual", globalShare: false });
  });

  it("preserves legacy automatic sharing when saved settings predate the sharing fields", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ userName: "Existing reader", roomId: "my-room" }));
    expect(loadAppSettings()).toMatchObject({
      userName: "Existing reader", roomId: "my-room", shareMode: "auto", globalShare: true,
    });
  });

  it.each([
    { shareMode: "auto" as const, globalShare: true },
    { shareMode: "auto" as const, globalShare: false },
    { shareMode: "manual" as const, globalShare: true },
    { shareMode: "manual" as const, globalShare: false },
  ])("preserves explicitly saved sharing preferences: %j", (preferences) => {
    saveAppSettings({ ...loadAppSettings(), ...preferences });
    expect(loadAppSettings()).toMatchObject(preferences);
  });

  it.each(["{bad json", "null", "[]"])("does not enable publishing when stored settings are invalid: %s", (raw) => {
    localStorage.setItem(SETTINGS_KEY, raw);
    expect(loadAppSettings()).toMatchObject({ shareMode: "manual", globalShare: false });
  });
});
