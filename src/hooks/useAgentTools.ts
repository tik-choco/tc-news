import { useEffect, useRef, useState } from "preact/hooks";
import type { Provider, ProviderStatus } from "@tik-choco/mistlib-mcp";
import { useT } from "../lib/i18n";
import { safeSetItem } from "../lib/safeStorage";

const ENABLED_KEY = "tc-news:mcp-enabled";

export function useAgentTools() {
  const t = useT();
  const translate = useRef(t);
  translate.current = t;
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(ENABLED_KEY) === "true"; }
    catch { return false; }
  });
  const enabledNow = useRef(enabled);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [status, setStatus] = useState<ProviderStatus>({ state: "unpaired" });

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let instance: Provider | undefined;
    let unsubscribe: (() => void) | undefined;
    void import("../lib/agent-tools/provider").then(({ createNewsProvider }) => {
      if (stopped || !enabledNow.current) return;
      instance = createNewsProvider(({ name, arguments: args, signal }) => {
        const copy = translate.current;
        const action = name === "add_feed" ? copy("mcp.addFeed")
          : name === "remove_feed" ? copy("mcp.removeFeed")
            : copy("mcp.changeRead");
        return !signal.aborted && window.confirm(`${copy("mcp.confirm")}
${action}
${JSON.stringify(args, null, 2)}`) && !signal.aborted;
      });
      setProvider(instance);
      setStatus(instance.status);
      unsubscribe = instance.onStatus(setStatus);
    }).catch(() => {
      if (!stopped) setStatus({ state: "error" });
    });
    return () => {
      stopped = true;
      unsubscribe?.();
      void instance?.dispose().catch(() => {});
    };
  }, [enabled]);

  function updateEnabled(next: boolean) {
    if (!safeSetItem(ENABLED_KEY, String(next))) return false;
    enabledNow.current = next;
    if (!next) {
      void provider?.dispose().catch(() => {});
      setProvider(null);
      setStatus({ state: "unpaired" });
    }
    setEnabled(next);
    return true;
  }

  return { enabled, updateEnabled, provider, status };
}
