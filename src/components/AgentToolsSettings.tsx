import { useState } from "preact/hooks";
import { Switch } from "@tik-choco/mistai/preact";
import type { useAgentTools } from "../hooks/useAgentTools";
import { useT } from "../lib/i18n";

export function AgentToolsSettings({ enabled, updateEnabled, provider, status }: ReturnType<typeof useAgentTools>) {
  const t = useT();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const paired = status.state === "connected" || !!status.fingerprint;

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setFailed(false);
    try {
      await operation();
      setCode("");
    }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return (
    <section aria-labelledby="mcp-heading">
      <h2 class="settings-heading" id="mcp-heading">{t("mcp.heading")}</h2>
      <p class="field-hint">{t("mcp.hint")}</p>
      <div class="checkbox-field">
        <Switch label={t("mcp.enable")} checked={enabled} onChange={(next) => {
          setCode("");
          setFailed(!updateEnabled(next));
        }} />
        <span>{t("mcp.enable")}</span>
      </div>
      <p role="status">{t(enabled ? `mcp.${status.state}` : "mcp.disabled")}</p>
      {enabled && provider && !paired && (
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!busy && code.trim()) void run(() => provider.pair(code.trim()));
        }}>
          <label class="field">
            <span>{t("mcp.code")}</span>
            <input type="password" autoComplete="off" value={code} disabled={busy}
              onInput={(event) => setCode(event.currentTarget.value)} />
          </label>
          <button class="btn" type="submit" disabled={busy || !code.trim()}>{t("mcp.pair")}</button>
        </form>
      )}
      {enabled && provider && (paired || status.state === "error" || status.state === "connecting") && (
        <button class="btn" type="button" disabled={busy} onClick={() => void run(() => provider.unpair())}>
          {t("mcp.unpair")}
        </button>
      )}
      {failed && <p role="alert">{t("mcp.failed")}</p>}
    </section>
  );
}
