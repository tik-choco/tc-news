import { afterEach, expect, it, vi } from "vitest";
import { publishArticleToChat } from "./chatShare";
import { getNode } from "./mistClient";

vi.mock("./mistClient", () => ({
  getNode: vi.fn(),
  storage_add: vi.fn(),
}));

const sharedArticleKey = "tc-shared-note-article-v1";

afterEach(() => {
  localStorage.removeItem(sharedArticleKey);
  vi.restoreAllMocks();
});

it("publishes the article in the shared format when network storage is unavailable", async () => {
  vi.mocked(getNode).mockRejectedValueOnce(new Error("Network unavailable"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const onUpdate = vi.fn();
  window.addEventListener("tc-shared-bus-local-update", onUpdate, { once: true });

  try {
    await publishArticleToChat({
      id: "article-1",
      title: "Headline",
      excerpt: "Summary",
      body: "Full article",
      tags: [],
      sourceLinks: [],
      authorDid: "",
      authorName: "",
      createdAt: 0,
    });

    expect(JSON.parse(localStorage.getItem(sharedArticleKey)!)).toMatchObject({
      from: "tc-news",
      cid: "",
      meta: { format: "markdown", text: "# Headline\n\nSummary\n\nFull article" },
    });
    expect(onUpdate.mock.calls[0]?.[0].detail).toMatchObject({
      v: 1,
      type: "updated",
      topic: "note-article",
    });
  } finally {
    window.removeEventListener("tc-shared-bus-local-update", onUpdate);
  }
});
