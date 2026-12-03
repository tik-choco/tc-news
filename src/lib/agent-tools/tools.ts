import { toolResult, type ToolDefinition, type ToolHandler } from "@tik-choco/mistlib-mcp/mcp";
import { loadAppSettings } from "../appSettings";
import { loadReadArticles, setArticleRead } from "../articleReadState";
import { loadMyArticles } from "../articleStore";
import { loadFeedItems, loadFeeds } from "../feedStore";
import { addFeedSubscription, removeFeedSubscription } from "../feedSubscriptions";
import { loadInterests } from "../interestStore";
import { getCachedReadablePage } from "../pageExtract";
import { rankRecommendations } from "../recommendation";
import { articleCandidate, feedCandidate } from "../recommendationCandidates";

type Field =
  | { type: "string"; minLength: number; maxLength: number }
  | { type: "boolean" }
  | { type: "integer"; minimum: number; maximum: number };
type Fields = Record<string, Field>;
type Input<P extends Fields> = {
  [K in keyof P]?: P[K]["type"] extends "string" ? string : P[K]["type"] extends "boolean" ? boolean : number;
};

const text = (maxLength: number): Field & { type: "string" } => ({ type: "string", minLength: 1, maxLength });
const limit = { type: "integer", minimum: 1, maximum: 100 } as const;

function valid(field: Field, value: unknown): boolean {
  switch (field.type) {
    case "string": return typeof value === "string" && value.trim().length >= field.minLength && [...value].length <= field.maxLength;
    case "boolean": return typeof value === "boolean";
    case "integer": return typeof value === "number" && Number.isInteger(value) && value >= field.minimum && value <= field.maximum;
  }
}

function defineTool<P extends Fields, K extends keyof P & string>(
  name: string, title: string, description: string,
  annotations: ToolDefinition["annotations"], properties: P, required: readonly K[],
  run: (input: Input<P> & Required<Pick<Input<P>, K>>) => object,
): { name: string; definition: ToolDefinition; handler: ToolHandler } {
  return {
    name,
    definition: {
      title, description, annotations,
      inputSchema: { type: "object", properties, required: [...required], additionalProperties: false },
    },
    handler(args, { signal }) {
      signal.throwIfAborted();
      if (!args || typeof args !== "object" || Array.isArray(args) ||
          required.some((key) => !Object.hasOwn(args, key)) ||
          Object.entries(args).some(([key, value]) => !Object.hasOwn(properties, key) || !valid(properties[key], value))) {
        throw new Error("Invalid tool arguments");
      }
      signal.throwIfAborted();
      const result = run(args as Input<P> & Required<Pick<Input<P>, K>>);
      return toolResult({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
    },
  };
}

function storedArticles() {
  const read = loadReadArticles();
  return [
    ...loadFeedItems().map((item) => ({
      candidate: feedCandidate(item), feedId: item.feedId, url: item.link, body: null,
    })),
    ...loadMyArticles().map((article) => ({
      candidate: articleCandidate(article), feedId: null, url: null, body: article.body,
    })),
  ].map(({ candidate, ...article }) => ({
    ...article, candidate, unread: !read.has(candidate.key),
  }));
}

function articleMetadata({ candidate, feedId, url, unread }: ReturnType<typeof storedArticles>[number]) {
  const { key, title, summary, publishedAt } = candidate;
  return { key, title, summary, publishedAt, feedId, url, unread };
}

function findArticle(key: string) {
  const article = storedArticles().find(({ candidate }) => candidate.key === key);
  if (!article) throw new Error("Article not found");
  return article;
}

const readOnly = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false };

export const newsTools = [
  defineTool("list_feeds", "List feeds", "List your subscribed feeds.", readOnly, {}, [],
    () => ({ feeds: loadFeeds() })),
  defineTool("list_articles", "List and search articles", "List collected feed articles and saved articles, newest first.",
    readOnly, { feedId: text(256), query: text(500), unread: { type: "boolean" }, limit }, [],
    (input) => {
      const query = input.query?.trim().toLowerCase();
      const articles = storedArticles()
        .filter(({ candidate, feedId, unread }) =>
          (input.feedId === undefined || input.feedId === feedId) &&
          (input.unread === undefined || input.unread === unread) &&
          (!query || [candidate.title, candidate.summary].some((value) => value.toLowerCase().includes(query))))
        .sort((a, b) => b.candidate.publishedAt - a.candidate.publishedAt)
        .slice(0, input.limit ?? 20)
        .map(articleMetadata);
      return { articles };
    }),
  defineTool("get_article", "Get article", "Get a saved article's body or a feed article's cached body, plus its summary.",
    readOnly, { key: text(4096) }, ["key"], ({ key }) => {
      const article = findArticle(key);
      const cached = article.url ? getCachedReadablePage(article.url) : null;
      const body = article.body ?? (cached
        ? new DOMParser().parseFromString(cached.html, "text/html").body.textContent
        : null);
      const preview = body?.slice(0, 48_000).replace(/[\uD800-\uDBFF]$/, "") ?? null;
      return { ...articleMetadata(article), body: preview, truncated: body !== null && preview !== body };
    }),
  defineTool("list_recommendations", "Get recommended articles", "Get articles ranked with your current recommendation preferences.",
    readOnly, { limit }, [], (input) => {
      const articles = storedArticles();
      const byKey = new Map(articles.map((article) => [article.candidate.key, article]));
      const recommendations = rankRecommendations(articles.map(({ candidate }) => candidate), loadInterests())
        .slice(0, input.limit ?? 20)
        .map(({ candidate, reason }) => ({ ...articleMetadata(byKey.get(candidate.key)!), reason }));
      return { recommendations };
    }),
  defineTool("add_feed", "Add feed", "Subscribe to an HTTP or HTTPS feed.", write,
    { url: text(2048), label: text(256) }, ["url"], ({ url, label }) => {
      const parsed = new URL(url.trim());
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new Error("Enter an HTTP or HTTPS feed URL without credentials");
      }
      const feed = addFeedSubscription(parsed.href, label, loadAppSettings().corsProxy);
      if (!feed) throw new Error("Could not save feed");
      return { feed };
    }),
  defineTool("remove_feed", "Remove feed", "Unsubscribe from a feed. Retain previously collected articles.",
    { destructiveHint: true }, { id: text(256) }, ["id"], ({ id }) => {
      if (!loadFeeds().some((feed) => feed.id === id)) throw new Error("Feed not found");
      if (!removeFeedSubscription(id)) throw new Error("Could not remove feed");
      return { id };
    }),
  defineTool("set_article_read", "Change article read status", "Mark an article as read or unread.", write,
    { key: text(4096), read: { type: "boolean" } }, ["key", "read"], ({ key, read }) => {
      findArticle(key);
      if (!setArticleRead(key, read)) throw new Error("Could not save reading status");
      return { key, unread: !read };
    }),
];
