import { cleanup, fireEvent, render, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../lib/i18n";
import { en, ja } from "../lib/i18n/messages";
import { zh } from "../lib/i18n/locales/zh";
import type { NewsArticle } from "../types";
import { ProgramView } from "./ProgramView";
import { SharedView } from "./SharedView";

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
afterEach(cleanup);

describe.each(Object.entries({ ja, en, zh }))("%s empty states", (locale, messages) => {
  beforeEach(() => localStorage.setItem("tc-news:locale", locale));

  it("explains the shared room and opens settings", () => {
    const view = render(<LocaleProvider><SharedView {...sharedProps} /></LocaleProvider>);
    const emptyState = within(view.container.querySelector(".empty-state")!);
    const copy = messages.shared;

    expect(emptyState.getByText(copy.emptyTitle)).toBeTruthy();
    expect(emptyState.getByText(`${copy.roomExplanation} ${copy.emptyDescWaiting}`)).toBeTruthy();
    fireEvent.click(emptyState.getByRole("button", { name: copy.openRoomSettings }));
    expect(sharedProps.onOpenRoomSettings).toHaveBeenCalledOnce();
  });

  it("explains why there is no program and opens Home to generate an article", () => {
    const view = render(<LocaleProvider><ProgramView {...programProps} /></LocaleProvider>);
    const emptyState = within(view.container.querySelector(".empty-state")!);
    const copy = messages.program;

    expect(emptyState.getByText(copy.emptyTitle)).toBeTruthy();
    expect(emptyState.getByText(copy.articlesEmpty)).toBeTruthy();
    fireEvent.click(emptyState.getByRole("button", { name: copy.openHome }));
    expect(programProps.onOpenHome).toHaveBeenCalledOnce();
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
  expect(emptyState.getByText(ja.shared.globalEmptyDesc)).toBeTruthy();
  fireEvent.click(emptyState.getByRole("button", { name: ja.shared.sourceRoom }));
  expect(view.getByText(ja.shared.emptyTitle)).toBeTruthy();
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
