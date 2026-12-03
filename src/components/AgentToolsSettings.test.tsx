import { act, cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, expect, it, vi } from "vitest";
import type { Provider } from "@tik-choco/mistlib-mcp";
import { AgentToolsSettings } from "./AgentToolsSettings";

vi.mock("../lib/i18n", () => ({ useT: () => (key: string) => key }));

afterEach(cleanup);

it("keeps the masked pairing code for retry and clears it on success or disable", async () => {
  const pair = vi.fn<Provider["pair"]>()
    .mockRejectedValueOnce(new Error("Temporary failure"))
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
  const input = ui.getByLabelText("mcp.code") as HTMLInputElement;
  const submit = ui.getByRole("button", { name: "mcp.pair" });

  fireEvent.input(input, { target: { value: "  sample-code  " } });
  await act(async () => { fireEvent.click(submit); });
  expect(ui.getByRole("alert").textContent).toBe("mcp.failed");
  expect(input.type).toBe("password");
  expect(input.value).toBe("  sample-code  ");

  await act(async () => { fireEvent.click(submit); });
  expect(pair.mock.calls).toEqual([["sample-code"], ["sample-code"]]);
  expect(ui.queryByRole("alert")).toBeNull();
  expect(input.value).toBe("");

  fireEvent.input(input, { target: { value: "another-code" } });
  fireEvent.click(ui.getByRole("switch", { name: "mcp.enable" }));
  expect(updateEnabled).toHaveBeenCalledWith(false);
  expect(input.value).toBe("");
});
