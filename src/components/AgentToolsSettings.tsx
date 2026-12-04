import { useState } from "preact/hooks";
import { Switch } from "@tik-choco/mistai/preact";
import type { useAgentTools } from "../hooks/useAgentTools";
import { useT } from "../lib/i18n";

export function AgentToolsSettings({ enabled, updateEnabled, provider, status }: ReturnType<typeof useAgentTools>) {
  const t = useT();
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [progress, setProgress] = useState<"pairing" | "unpairing" | null>(null);
  const [failure, setFailure] = useState<"pairFailed" | "failed" | null>(null);
  const busy = progress !== null;
  const paired = status.state === "connected" || !!status.fingerprint;

  async function run(action: "pairing" | "unpairing", operation: () => Promise<void>) {
    setProgress(action);
    setFailure(null);
    try {
      await operation();
      setCode("");
      setShowCode(false);
    }
    catch { setFailure(action === "pairing" ? "pairFailed" : "failed"); }
    finally { setProgress(null); }
  }

  return (
    <section aria-labelledby="mcp-heading">
      <h2 class="settings-heading" id="mcp-heading">{t("mcp.heading")}</h2>
      <p class="field-hint">{t("mcp.hint")}</p>
      <div class="checkbox-field">
        <Switch label={t("mcp.enable")} checked={enabled} onChange={(next) => {
          setCode("");
          setShowCode(false);
          setFailure(updateEnabled(next) ? null : "failed");
        }} />
        <span>{t("mcp.enable")}</span>
      </div>
      <p role="status" aria-live="polite">{t(enabled ? `mcp.${progress ?? status.state}` : "mcp.disabled")}</p>
      {enabled && provider && !paired && (
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!busy && code.trim()) void run("pairing", () => provider.pair(code.trim()));
        }}>
          <label class="field">
            <span>{t("mcp.code")}</span>
            <input type={showCode ? "text" : "password"} autoComplete="off" value={code} disabled={busy}
              onInput={(event) => setCode(event.currentTarget.value)} />
          </label>
          <button class="btn" type="button" onClick={() => setShowCode(!showCode)}>
            {t(showCode ? "mcp.hideCode" : "mcp.showCode")}
          </button>
          <button class="btn" type="submit" disabled={busy || !code.trim()}>
            {t(progress === "pairing" ? "mcp.pairing" : "mcp.pair")}
          </button>
        </form>
      )}
      {enabled && provider && (paired || status.state === "error" || status.state === "connecting") && (
        <button class="btn" type="button" disabled={busy} onClick={() => void run("unpairing", () => provider.unpair())}>
          {t(progress === "unpairing" ? "mcp.unpairing" : "mcp.unpair")}
        </button>
      )}
      {failure && <p role="alert">{t(`mcp.${failure}`)}</p>}
    </section>
  );
}
