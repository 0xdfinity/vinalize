import { agentOnboardingDoc } from "@/lib/agent-onboarding";
import { config, FAUCET_URL } from "@/lib/config";

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  return new Response(
    agentOnboardingDoc({
      siteUrl: origin,
      rpcUrl: config.rpcUrl,
      chainId: config.chainId,
      realmPath: config.realmPath,
      faucetUrl: FAUCET_URL,
    }),
    {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
