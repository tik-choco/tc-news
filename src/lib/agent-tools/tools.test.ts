import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFINITION_DIGEST_META, McpServer, definitionDigest,
  type ConfirmRequest,
} from "@tik-choco/mistlib-mcp/mcp";
import { MCP_VERSION } from "@tik-choco/mistlib-mcp";
import { loadReadArticles } from "../articleReadState";
import { upsertMyArticle } from "../articleStore";
import { loadFeeds, saveFeedItems, saveFeeds } from "../feedStore";
import { newsTools } from "./tools";

async function connect(confirm = vi.fn<(request: ConfirmRequest) => boolean>(() => false)) {
  const replies = new Map<number, { result?: unknown; error?: unknown }>();
  const server = new McpServer({
    namespace: "tc-news",
    transport: {
      send(bytes) {
        const reply = JSON.parse(new TextDecoder().decode(bytes));
        if (reply.id !== undefined) replies.set(reply.id, reply);
      },
      onMessage: () => () => {},
    },
    confirm,
  });
  let nextId = 0;
  const receive = (request: object) =>
    server.receive(new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", ...request })));
  async function request(method: string, params: object = {}) {
    const id = ++nextId;
    await receive({ id, method, params });
    await vi.waitFor(() => expect(replies.has(id)).toBe(true), { interval: 1 });
    return replies.get(id)!;
  }
  try {
    for (const tool of newsTools) server.registerTool(tool.name, tool.definition, tool.handler);
    await request("initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } });
    await receive({ method: "notifications/initialized" });
  } catch (error) {
    server.dispose();
    throw error;
  }
  return {
    server,
    request,
    async call(name: string, args: object) {
      const tool = newsTools.find((entry) => entry.name === name)!;
      return request("tools/call", {
        name, arguments: args, _meta: { [DEFINITION_DIGEST_META]: definitionDigest(name, tool.definition) },
      });
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  saveFeeds([{ id: "source", url: "https://example.test/rss", label: "Example", enabled: true, addedAt: 1 }]);
  saveFeedItems([{
    id: "story", feedId: "source", feedLabel: "Example", link: "https://example.test/story",
    title: "Climate news", summary: "From RSS", publishedAt: 2, fetchedAt: 2,
  }]);
  upsertMyArticle({
    id: "saved", title: "Saved news", excerpt: "A summary", body: "# Full article",
    tags: [], sourceLinks: [], authorDid: "", authorName: "", createdAt: 1,
  });
});

describe("TC News MCP tools", () => {
  it("lists and calls read-only tools without asking for confirmation", async () => {
    const confirm = vi.fn(() => false);
    const { request, call, server } = await connect(confirm);
    try {
      const listing = await request("tools/list");
      expect(listing?.result).toMatchObject({ tools: expect.arrayContaining(newsTools.map(({ name, definition }) => ({
        name, ...definition,
      }))) });
      expect((await call("list_feeds", {}))?.result).toMatchObject({ structuredContent: { feeds: [{ id: "source" }] } });
      expect((await call("list_articles", { feedId: "source", unread: true, query: "CLIMATE", limit: 1 }))?.result)
        .toMatchObject({ structuredContent: { articles: [{ key: "feed:story", unread: true }] } });
      expect((await call("get_article", { key: "article:saved" }))?.result)
        .toMatchObject({ structuredContent: { summary: "A summary", body: "# Full article" } });
      expect((await call("list_recommendations", { limit: 1 }))?.result)
        .toMatchObject({ structuredContent: { recommendations: [{ key: "feed:story" }] } });
      expect(await call("list_articles", { limit: 0 })).toHaveProperty("error");
      expect(await call("get_article", { key: "article:saved", extra: true })).toHaveProperty("error");
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      server.dispose();
    }
  });

  it("rejects each write without confirmation and leaves the data intact", async () => {
    const confirm = vi.fn(() => false);
    const { call, server } = await connect(confirm);
    try {
      expect(await call("add_feed", { url: "https://example.test/other", label: "Other" })).toMatchObject({ error: { message: "Confirmation denied" } });
      expect(await call("remove_feed", { id: "source" })).toMatchObject({ error: { message: "Confirmation denied" } });
      expect(await call("set_article_read", { key: "feed:story", read: true })).toMatchObject({ error: { message: "Confirmation denied" } });
      expect(confirm).toHaveBeenCalledTimes(3);
      expect(loadFeeds().map(({ id }) => id)).toEqual(["source"]);
      expect(loadReadArticles().size).toBe(0);
    } finally {
      server.dispose();
    }
  });

  it("applies approved writes to the stores used by the app", async () => {
    const { call, server } = await connect(vi.fn(() => true));
    try {
      expect((await call("add_feed", { url: "file:///feed.xml", label: "Invalid" }))?.result).toMatchObject({ isError: true });
      await call("add_feed", { url: "https://example.test/other", label: "Other" });
      await call("remove_feed", { id: "source" });
      expect(loadFeeds().map(({ label }) => label)).toEqual(["Other"]);
      await call("set_article_read", { key: "feed:story", read: true });
      expect((await call("list_articles", { unread: false }))?.result)
        .toMatchObject({ structuredContent: { articles: [{ key: "feed:story", unread: false }] } });
      await call("set_article_read", { key: "feed:story", read: false });
      expect(loadReadArticles().size).toBe(0);
    } finally {
      server.dispose();
    }
  });

  it("checks cancellation and input validation in the handler", () => {
    const tool = newsTools.find(({ name }) => name === "remove_feed")!;
    expect(() => tool.handler({ id: "source" }, { requestId: 1, signal: AbortSignal.abort() })).toThrow();
    expect(() => tool.handler({ id: " " }, { requestId: 2, signal: new AbortController().signal })).toThrow("Invalid tool arguments");
    expect(loadFeeds()).toHaveLength(1);
  });
});
