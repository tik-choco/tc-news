import { createProvider, fromSharedNodeScope } from "@tik-choco/mistlib-mcp";
import { createMistNode } from "../network";
import { localNodeId } from "../mistClient";
import { newsTools } from "./tools";

export const AGENT_TOOLS_NAMESPACE = "tc-news";

export function createNewsProvider(confirm: NonNullable<Parameters<typeof createProvider>[0]["confirm"]>) {
  const provider = createProvider({
    namespace: AGENT_TOOLS_NAMESPACE,
    title: "TC News",
    transport: fromSharedNodeScope(createMistNode, localNodeId()),
    confirm,
  });
  try {
    for (const { name, definition, handler } of newsTools) {
      provider.registerTool(name, definition, handler);
    }
    return provider;
  } catch (error) {
    void provider.dispose().catch(() => {});
    throw error;
  }
}
