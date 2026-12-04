import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/preact";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewsArticle } from "../types";
import { ArticleReader } from "./ArticleReader";

vi.mock("../lib/linkPreview", () => ({ mediaPreviewsEnabled: () => false }));
vi.mock("../hooks/useLinkPreview", () => ({ useLinkPreview: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

function article(id: string, sourceLinks: NewsArticle["sourceLinks"] = []): NewsArticle {
  return {
    id,
    title: id,
    excerpt: "",
    body: "Article text",
    tags: [],
    sourceLinks,
    authorDid: "did:example:author",
    authorName: "Author",
    createdAt: 0,
  };
}

describe("article source navigation", () => {
  it("focuses the matching source list without changing the article hash route", () => {
    history.replaceState(null, "", "/#/shared/article-b");
    const source = { title: "Original report", url: "https://example.com/report" };
    const { getAllByRole } = render(
      <>
        <ArticleReader article={article("article-a", [source])} />
        <ArticleReader article={article("article-b", [source])} />
      </>,
    );
    const reader = within(getAllByRole("article")[1]);
    const heading = reader.getByRole("heading", { name: "出典" });
    const scroll = vi.spyOn(heading, "scrollIntoView");

    fireEvent.click(reader.getByRole("button", { name: "出典を見る（1件）" }));

    expect(document.activeElement).toBe(heading);
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(location.hash).toBe("#/shared/article-b");
    expect(reader.getAllByRole("link", { name: /Original report/ })).toHaveLength(1);
  });

  it("does not offer source navigation when no source links are stored", () => {
    const { queryByRole } = render(<ArticleReader article={article("article-a")} />);

    expect(queryByRole("button", { name: /出典を見る/ })).toBeNull();
    expect(queryByRole("heading", { name: "出典" })).toBeNull();
  });
});

describe("copy article link", () => {
  const expectedUrl = `${location.origin}/news/#/shared/article%2Fa/room%20one`;

  function renderReader(writeText: (url: string) => Promise<void>) {
    history.replaceState(null, "", "/news/#/feed");
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as Clipboard);
    return render(<ArticleReader article={article("article/a")} shareRoom="room one" />);
  }

  it("copies the room-specific article URL and confirms success", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const view = renderReader(writeText);

    fireEvent.click(view.getByRole("button", { name: "リンクをコピー" }));

    expect(writeText).toHaveBeenCalledWith(expectedUrl);
    await waitFor(() => expect(view.getByRole("status").textContent).toBe("リンクをコピーしました"));
    expect(location.hash).toBe("#/feed");
  });

  it("offers a selectable, accessible URL when copying fails", async () => {
    const view = renderReader(vi.fn().mockRejectedValue(new Error("Clipboard denied")));

    fireEvent.click(view.getByRole("button", { name: "リンクをコピー" }));

    const input = await view.findByRole("textbox", { name: "リンクを手動でコピー" }) as HTMLInputElement;
    expect(input.value).toBe(expectedUrl);
    expect(input.readOnly).toBe(true);
    input.focus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(expectedUrl.length);
    expect(view.getByRole("status").textContent).toBe("リンクを手動でコピー");
    const { violations } = await axe.run(view.container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(violations).toEqual([]);
  });
});
