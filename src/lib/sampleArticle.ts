import type { NewsArticle } from "../types";

const sampleContent = {
  ja: {
    title: "サンプル記事",
    excerpt: "雨がやむまで、図書館の窓辺で読書をしました。",
    body: `## 雨の日の図書館

雨が降り出すと、窓辺の席から庭の木々がよく見えました。借りる本を一冊選んでから、雨がやむまでその席で読みました。`,
  },
  en: {
    title: "Sample article",
    excerpt: "I read by the library window until the rain stopped.",
    body: `## A rainy day at the library

When it started to rain, I could see the garden trees clearly from the window seat. I picked a book to borrow and read there until the rain stopped.`,
  },
  zh: {
    title: "示例文章",
    excerpt: "我坐在图书馆的窗边读书，直到雨停。",
    body: `## 雨天的图书馆

下起雨时，从窗边的座位可以清楚地看到花园里的树。我挑了一本想借的书，坐在那里读到雨停。`,
  },
};

export function getSampleArticle(locale: string): NewsArticle {
  const language = locale === "ja" || locale === "zh" ? locale : "en";
  return {
    ...sampleContent[language],
    id: "onboarding-sample",
    tags: [],
    sourceLinks: [],
    authorDid: "",
    authorName: "TC News",
    createdAt: Date.UTC(2026, 0, 1),
  };
}
