import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AgentPage from "@/app/agent/page";
import type { Activity } from "@/lib/market";

const REALM = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize";
const RPC_URL = "https://rpc.onyx.testnets.gno.land:443";
const AGENT_ADDRESS = "g1agent0000000000000000000000000000000000";
const CANONICAL = "https://vinalize.vercel.app";

const mocks = vi.hoisted(() => ({
  useAgentActivity: vi.fn(),
  config: {
    isConfigured: true,
    agentAddress: "",
    realmPath: "",
    rpcUrl: "",
    chainId: "",
    siteUrl: "",
  },
}));

vi.mock("@/hooks/use-markets", () => ({ useAgentActivity: mocks.useAgentActivity }));
vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  config: mocks.config,
}));

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 1n,
    marketId: 7n,
    bettor: "g1agent",
    side: "yes",
    stakeUgnot: 1_000_000n,
    height: 1_450_010n,
    ...overrides,
  };
}

function readyQuery(activities: Activity[]) {
  return {
    data: activities,
    isPending: false,
    isError: false,
    refetch: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  mocks.config.isConfigured = true;
  mocks.config.agentAddress = "";
  mocks.config.realmPath = REALM;
  mocks.config.rpcUrl = RPC_URL;
  mocks.config.chainId = "onyx-1";
  mocks.config.siteUrl = "";
  mocks.useAgentActivity.mockReset();
});

describe("agent page", () => {
  it("leads with the prompt to paste, above the guardrails", () => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    render(<AgentPage />);

    expect(screen.getByRole("heading", { name: "Paste this to an agent" })).toBeInTheDocument();
    expect(
      screen.getByText("It reads the live board and places one test bet, from a wallet session you authorize."),
    ).toBeInTheDocument();

    const promptBlock = screen.getByTestId("agent-prompt");
    const guardrailHeading = screen.getByRole("heading", { name: "What you can rely on" });
    expect(promptBlock.compareDocumentPosition(guardrailHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the prompt" })).toBeEnabled();
  });

  it("states the guardrails in plain words", () => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    render(<AgentPage />);

    for (const line of [
      "You authorize the wallet session, and you can revoke it.",
      "Every bet is simulated and checked against the policy before it is sent.",
      "One bet per run.",
      "The agent never asks for a private key or password.",
    ]) {
      expect(screen.getByText(line)).toBeInTheDocument();
    }
  });

  it("drops the repository pointer and names the card and the realm instead", () => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    render(<AgentPage />);

    expect(screen.queryByText("How to run your own")).not.toBeInTheDocument();
    expect(screen.queryByText("agent/")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What the agent reads" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /vinalize/ })).toHaveAttribute(
      "href",
      "https://gnoweb.onyx.testnets.gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize",
    );
  });

  it("shows no dead activity panel when no agent address is configured", () => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    render(<AgentPage />);

    expect(
      screen.getByText(/No agent is published for this deployment/),
    ).toBeInTheDocument();
    expect(screen.queryByText("No agent bets recorded yet.")).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Agent address")).toBeInTheDocument();
    expect(mocks.useAgentActivity).toHaveBeenCalledWith("", 50);
  });

  it("keeps the user-visible copy free of double dashes", () => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    const { container } = render(<AgentPage />);
    expect(container.textContent ?? "").not.toMatch(/--/);
  });

  it("lists the agent bets when an address is configured", () => {
    mocks.config.agentAddress = AGENT_ADDRESS;
    mocks.useAgentActivity.mockReturnValue(readyQuery([makeActivity()]));
    render(<AgentPage />);

    expect(screen.getByText("g1agent00…000000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Market #7" })).toHaveAttribute("href", "/market/7");
    expect(screen.getByText("YES")).toBeInTheDocument();
    expect(screen.getByText("1 GNOT")).toBeInTheDocument();
    expect(screen.queryByText(/No agent is published/)).not.toBeInTheDocument();
    expect(mocks.useAgentActivity).toHaveBeenCalledWith(AGENT_ADDRESS, 50);
  });

  it("shows an honest empty state when the agent has not bet", () => {
    mocks.config.agentAddress = AGENT_ADDRESS;
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    render(<AgentPage />);

    expect(screen.getByText("No agent bets recorded yet.")).toBeInTheDocument();
  });

  it("offers a retry when the activity read fails", () => {
    mocks.config.agentAddress = AGENT_ADDRESS;
    const refetch = vi.fn(async () => undefined);
    mocks.useAgentActivity.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      refetch,
    });
    render(<AgentPage />);

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("stays neutral without a retry when the deployment is not configured", () => {
    mocks.config.isConfigured = false;
    mocks.config.agentAddress = AGENT_ADDRESS;
    mocks.useAgentActivity.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
      refetch: vi.fn(async () => undefined),
    });
    render(<AgentPage />);

    expect(screen.getByText("Can't reach the network")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("agent page connection", () => {
  beforeEach(() => {
    mocks.useAgentActivity.mockReturnValue(readyQuery([]));
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
  });

  it("hands any agent one prompt to paste", async () => {
    render(<AgentPage />);

    const prompt = screen.getByTestId("agent-prompt").textContent ?? "";
    expect(prompt).toContain("http://localhost:3000/agent.md");
    expect(prompt).toContain(REALM);
    expect(prompt).toContain(RPC_URL);

    fireEvent.click(screen.getByRole("button", { name: "Copy the prompt" }));
    await waitFor(() =>
      expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith(prompt),
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("answers the tap even when the browser refuses the clipboard", async () => {
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => { throw new Error("NotAllowedError"); }) },
    });
    render(<AgentPage />);

    fireEvent.click(screen.getByRole("button", { name: "Copy the prompt" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Press Ctrl C" })).toBeInTheDocument(),
    );
  });

  it("carries the canonical card URL when the site URL is set", () => {
    mocks.config.siteUrl = CANONICAL;
    render(<AgentPage />);

    expect(screen.getByTestId("agent-prompt").textContent ?? "").toContain(
      `${CANONICAL}/agent.md`,
    );
    expect(screen.getByRole("link", { name: /Agent card:/ })).toHaveAttribute(
      "href",
      `${CANONICAL}/agent.md`,
    );
  });

  it("links the card an agent reads", () => {
    render(<AgentPage />);
    expect(screen.getByRole("link", { name: /Agent card:/ })).toHaveAttribute(
      "href",
      "http://localhost:3000/agent.md",
    );
  });

  it("looks up bets from any agent address", () => {
    render(<AgentPage />);
    const address = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

    fireEvent.change(screen.getByLabelText("Agent address"), { target: { value: address } });
    fireEvent.click(screen.getByRole("button", { name: "Show bets" }));

    expect(mocks.useAgentActivity).toHaveBeenLastCalledWith(address, 50);
  });

  it("refuses a lookup that is not a wallet address", () => {
    render(<AgentPage />);

    fireEvent.change(screen.getByLabelText("Agent address"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Show bets" }));

    expect(screen.getByText("Not a wallet address")).toBeInTheDocument();
    expect(mocks.useAgentActivity).toHaveBeenLastCalledWith("", 50);
  });
});
