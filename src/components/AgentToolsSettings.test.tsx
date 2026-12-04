import { act, cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, expect, it, vi } from "vitest";
import type { Provider } from "@tik-choco/mistlib-mcp";
import { AgentToolsSettings } from "./AgentToolsSettings";
import { mcp } from "../lib/i18n/catalog/mcp";

vi.mock("../lib/i18n", async (importOriginal) => {
  const { translate } = await importOriginal<typeof import("../lib/i18n")>();
  return { useT: () => (key: string) => translate("en", key) };
});

afterEach(cleanup);

it("keeps the masked pairing code for retry and clears it on success or disable", async () => {
  let rejectPair!: (reason: Error) => void;
  const pendingPair = new Promise<void>((_, reject) => { rejectPair = reject; });
  const pair = vi.fn<Provider["pair"]>()
    .mockReturnValueOnce(pendingPair)
    .mockResolvedValueOnce(undefined);
  const provider: Provider = {
    pair,
    status: { state: "unpaired" },
    registerTool: vi.fn(),
    unpair: vi.fn(),
    onStatus: vi.fn(),
    dispose: vi.fn(),
  };
  const updateEnabled = vi.fn(() => true);
  const ui = render(<AgentToolsSettings enabled updateEnabled={updateEnabled}
    provider={provider} status={provider.status} />);
  const input = ui.getByLabelText(mcp.en.code) as HTMLInputElement;
  const submit = ui.getByRole("button", { name: mcp.en.pair });

  fireEvent.input(input, { target: { value: "  sample-code  " } });
  fireEvent.click(submit);
  expect(ui.getByRole("button", { name: mcp.en.pairing })).toBe(submit);
  expect(ui.getByRole("status").getAttribute("aria-live")).toBe("polite");
  expect(ui.getByRole("status").textContent).toBe(mcp.en.pairing);

  await act(async () => { rejectPair(new Error("Temporary failure")); });
  expect(ui.getByRole("alert").textContent).toBe(
    "Pairing failed. Check the code or generate a new one in the gateway. Keep TC News open and try again.",
  );
  expect(input.type).toBe("password");
  expect(input.value).toBe("  sample-code  ");

  fireEvent.click(ui.getByRole("button", { name: mcp.en.showCode }));
  expect(input.type).toBe("text");
  fireEvent.click(ui.getByRole("button", { name: mcp.en.hideCode }));
  expect(input.type).toBe("password");

  await act(async () => { fireEvent.click(submit); });
  expect(pair.mock.calls).toEqual([["sample-code"], ["sample-code"]]);
  expect(ui.queryByRole("alert")).toBeNull();
  expect(input.value).toBe("");

  fireEvent.input(input, { target: { value: "another-code" } });
  fireEvent.click(ui.getByRole("switch", { name: mcp.en.enable }));
  expect(updateEnabled).toHaveBeenCalledWith(false);
  expect(input.value).toBe("");
});
