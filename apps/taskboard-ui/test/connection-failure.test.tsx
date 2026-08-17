// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { ConnectionFailure } from "../src/components/ConnectionFailure.js";

it("explains the local-service failure and offers a retry", async () => {
  const retry = vi.fn();
  render(<ConnectionFailure message="transport unavailable" onRetry={retry} />);
  expect(screen.getByRole("alert")).toHaveTextContent("transport unavailable");
  expect(screen.getByText("node dist/mcp/diagnose.js")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "重新连接" }));
  expect(retry).toHaveBeenCalledOnce();
});
