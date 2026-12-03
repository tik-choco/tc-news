# TC News (tc-news)

[English](./README.md) · [日本語](./README.ja.md) · **简体中文**

TC News 是一款新闻应用。它会自动收集 RSS 订阅源，使用大语言模型（LLM）生成新闻文章，再通过 mistlib 的 P2P 房间分享给所有成员。它是 tik-choco 系列的一部分（包括 tc-chat、tc-note、tc-town 等）。

https://tik-choco.github.io/tc-news/

## Features

- **RSS 收集** — 添加 RSS 2.0 / Atom 订阅源后，应用会定期自动收集内容。对于禁止跨源请求的订阅源，应用会通过可配置的 CORS 代理获取内容。
- **个性化推荐** — 首页的 RSS 列表和全局新闻列表会根据你在当前设备上的点击和前台阅读行为自动学习。你也可以在文章菜单中提交主题反馈。在设置的推荐设置中，可以切换「为你推荐」和「最新」，暂停或重置学习，或者恢复已隐藏的文章。推荐历史保留在本机，此功能不会额外向外部服务发送请求。
- **自动生成文章** — 使用任意兼容 OpenAI API 的大语言模型，将收集到的条目整理成 Markdown 格式的新闻文章。支持实时预览生成内容，也可以开启自动生成模式。
- **P2P 分享** — 通过带有 DID 签名的消息向 mistlib 房间广播文章。房间里的所有成员都能收到文章，稍后加入的成员也能收到历史记录。
- **与 tc-chat 集成** — 通过同源共享总线（`note-article` 主题）将生成的文章发送到 tc-chat。

## Development

```sh
cp .env.example .env   # 可选：在本地开发引擎时设置 MISTLIB_LOCAL
npm install
npm run dev
```

mistlib 引擎（`@tik-choco/mistlib`）和 JavaScript 封装（`@tik-choco/mistlib-web`）均通过 npm 提供。常规开发无需 Rust 工具链。如果要使用本地构建的引擎，请按照 `.env.example` 中的说明设置 `MISTLIB_LOCAL`。

在设置界面中配置大语言模型服务商的基础 URL、API 密钥和模型。API 密钥仅保存在浏览器的 localStorage 中，不会写入仓库。

在 tik-choco 工作区中，从父目录运行 `just dev tc-news`，然后打开 `http://localhost:8180/tc-news/`。应用会通过 `/__dev__/status` 识别工作区代理，随后自动使用同源的 `/__cors/` 中继获取 RSS 订阅源、文章全文和链接预览。这样在开发时可以避开浏览器的 CORS 限制，无需依赖公共代理。单独运行 Vite 或使用生产构建时，应用会先尝试直接获取，失败后再使用已配置的 CORS 代理。该外部服务必须可用且配置正确。例如，`corsproxy.io` 返回 `401` 时，需要有效的 API 密钥。更改开发环境设置后，请重新加载页面，清除缓存的请求失败记录。

## Deployment

推送到 `main` 会触发 GitHub Actions（`.github/workflows/deploy.yml`），以 `VITE_BASE_PATH=/tc-news/` 为基础路径部署到 GitHub Pages。

## Architecture

应用遵循 tik-choco 系列的约定，使用 Preact、Vite、TypeScript 和原生 CSS。文章以带 DID 签名的消息通过 mistlib P2P 房间分发。同一浏览器内通过共享总线（BroadcastChannel）将文章传给同系列应用。

推荐功能目前根据文章文本、标签和分类排序，并考虑短期和长期兴趣随时间衰减、新主题探索和来源多样性。推荐范围包括已收集的 RSS 条目和已接收的全局新闻文章，不会发现新网站。等待加载、在后台标签页中打开文章以及全文加载失败都不会计为全文阅读。关闭阅读界面或返回首页后，推荐会自动更新。在阅读或多选期间，列表顺序保持稳定。仅更新曝光次数时，卡片不会重新排序。这是首版基于内容的实现，语义嵌入将在后续阶段引入。

私有推荐数据使用同步的 localStorage 保存，使暂停学习的设置在异步的 mist KV 启动前就能读取。存储上限为 500 条文章记录和 300 KB，访问时会删除超过 30 天的记录。暂停设置保存在单独的小型记录中，即使历史记录保存失败也能保留。重置或其他上下文对存储的更改会使阅读令牌失效。曝光次数按文章汇总，并在同一会话内去重。应用不会收集按展示位置记录的分析日志。

平时不会显示推荐理由。要查看理由，请在设置底部开启开发者模式。该设置仅适用于 tc-news，不会切换依赖。设置页底部还会显示当前运行的 mistlib 版本，无法获取时显示 `—`。在开发环境中、使用本地引擎时，或构建包含未提交的更改时，无论开发者模式是否开启，都会显示共用的诊断横幅。
