import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCreateMarketAction } from "@/components/markets/create-market-dialog";

const mocks = vi.hoisted(() => ({ useAdena: vi.fn() }));
vi.mock("@/hooks/use-adena", () => ({ useAdena: mocks.useAdena }));

const call = vi.fn(async () => ({ hash: "ABCDEF1234567890" }));

beforeEach(() => {
  call.mockClear();
  mocks.useAdena.mockReturnValue({ call });
});

describe("useCreateMarketAction", () => {
  it.each([
    ["balance", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", "250000000"],
    ["wrapped_balance", "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5", "250000000"],
    ["supply", "", "250000000"],
    ["wrapped_supply", "", "250000000"],
    ["gov_passes", "47", "0"],
    ["gov_denied", "12", "0"],
    ["valset_count", "", "50"],
  ] as const)(
    "sends the selected %s resolver",
    async (resolverKind, target, thresholdText) => {
      const client = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const { result } = renderHook(() => useCreateMarketAction(), { wrapper });

      await act(async () => {
        await result.current({
          question: "Will the target hold the threshold?",
          closeHeight: "500",
          resolverKind,
          target,
          threshold: BigInt(thresholdText),
        });
      });

      expect(call).toHaveBeenCalledWith(
        {
          func: "CreateMarket",
          args: ["Will the target hold the threshold?", "500", resolverKind, target, thresholdText],
        },
        "create",
      );
    },
  );
});
