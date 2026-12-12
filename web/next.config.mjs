import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

// Next.js dev executes modules through eval(); production bundles do not.
const cspScriptSrc =
  process.env.NODE_ENV === "production"
    ? "'self' 'unsafe-inline'"
    : "'self' 'unsafe-inline' 'unsafe-eval'";

// Blog images live on IPFS, so the gateway origin the app renders them through
// must be allowed by img-src. Derived from the same env the markdown rewrite uses.
const ipfsGateway = process.env.NEXT_PUBLIC_IPFS_GATEWAY ?? "https://ipfs.io/ipfs/";
let ipfsOrigin = "https://ipfs.io";
try {
  ipfsOrigin = new URL(ipfsGateway).origin;
} catch {
  ipfsOrigin = "https://ipfs.io";
}
const cspImgSrc = `'self' data: ${ipfsOrigin} https://i.ytimg.com`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: path.join(projectRoot, ".."),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src ${cspScriptSrc}; style-src 'self' 'unsafe-inline'; img-src ${cspImgSrc}; font-src 'self' data:; connect-src 'self' https: wss:; form-action 'self'`,
          },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
