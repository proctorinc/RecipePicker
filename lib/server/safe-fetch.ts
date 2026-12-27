import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

import { UserFacingError } from "@/lib/server/errors";

export type SafeFetchOptions = {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  /** Cancels the download, in addition to the timeout. */
  signal?: AbortSignal;
  /** Overrides the public-address rule. Tests use it to reach a local server. */
  isAllowedAddress?: (address: string) => boolean;
};

export type SafeFetchResponse = {
  url: string;
  status: number;
  ok: boolean;
  contentType: string;
  /** The charset named in the Content-Type header, if any. */
  charset?: string | null;
  body: Buffer;
};

const UNREACHABLE_MESSAGE = "That address can't be used. Enter a public web address.";

const blockedIpv4 = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) blockedIpv4.addSubnet(network, prefix, "ipv4");

// Only global unicast IPv6 is public. This also rejects loopback, link-local,
// unique-local, IPv4-mapped and NAT64 addresses.
const globalIpv6 = new net.BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new net.BlockList();
blockedIpv6.addSubnet("2001::", 23, "ipv6");
blockedIpv6.addSubnet("2001:db8::", 32, "ipv6");
blockedIpv6.addSubnet("2002::", 16, "ipv6");
blockedIpv6.addSubnet("3fff::", 20, "ipv6");

export function isPublicIpAddress(address: string) {
  const family = net.isIP(address);
  if (family === 4) return !blockedIpv4.check(address, "ipv4");
  if (family === 6) return globalIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
  return false;
}

/** Checks a URL that other code will fetch. Prefer `safeFetch`, which also checks at connection time. */
export async function assertPublicUrl(
  value: string,
  isAllowed: (address: string) => boolean = isPublicIpAddress,
): Promise<URL> {
  const url = parsePublicUrl(value, isAllowed);
  if (net.isIP(hostOf(url))) return url;

  const addresses = await new Promise<string[]>((resolve, reject) => {
    dnsLookup(hostOf(url), { all: true }, (error, results) => {
      if (error) reject(new UserFacingError("We couldn't find that website. Check the address and try again.", { cause: error }));
      else resolve(results.map((result) => result.address));
    });
  });
  if (addresses.length === 0 || !addresses.every(isAllowed)) throw new UserFacingError(UNREACHABLE_MESSAGE);
  return url;
}

/** Downloads a user-supplied URL without letting it reach private hosts or exhaust memory. */
export async function safeFetch(value: string, options: SafeFetchOptions): Promise<SafeFetchResponse> {
  const isAllowed = options.isAllowedAddress ?? isPublicIpAddress;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const maxRedirects = options.maxRedirects ?? 5;
  let url = parsePublicUrl(value, isAllowed);

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const result = await requestOnce(url, options, isAllowed, signal);
    if (!("location" in result)) return result;
    url = parsePublicUrl(new URL(result.location, url).toString(), isAllowed);
  }
  throw new UserFacingError("That address redirected too many times.");
}

function parsePublicUrl(value: string, isAllowed: (address: string) => boolean) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UserFacingError("Enter a valid web address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UserFacingError("Enter a web address that starts with http or https.");
  }
  if (url.username || url.password) throw new UserFacingError(UNREACHABLE_MESSAGE);
  if (net.isIP(hostOf(url)) && !isAllowed(hostOf(url))) throw new UserFacingError(UNREACHABLE_MESSAGE);
  return url;
}

function hostOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "");
}

function requestOnce(
  url: URL,
  options: SafeFetchOptions,
  isAllowed: (address: string) => boolean,
  signal: AbortSignal,
): Promise<SafeFetchResponse | { location: string }> {
  // Validating inside the socket's own lookup means the checked address is the
  // one connected to, so a second DNS answer cannot swap in a private host.
  const lookup: net.LookupFunction = (hostname, lookupOptions, callback) => {
    dnsLookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error) return callback(error, "", 0);
      if (addresses.length === 0 || !addresses.every(({ address }) => isAllowed(address))) {
        return callback(new UserFacingError(UNREACHABLE_MESSAGE), "", 0);
      }
      if (lookupOptions.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };

  return new Promise((resolve, reject) => {
    const fail = (error: unknown) => {
      reject(error instanceof UserFacingError
        ? error
        : new UserFacingError("We couldn't download from that address. Try again, or use a different one.", { cause: error }));
    };
    const request = (url.protocol === "https:" ? https : http).get(url, {
      agent: false,
      headers: { "user-agent": "Mozilla/5.0 (compatible; RecipePicker/1.0)", ...options.headers, "accept-encoding": "identity" },
      lookup,
      signal,
    }, (response) => {
      const status = response.statusCode ?? 0;
      const tooLarge = () => {
        fail(new UserFacingError("That file is too large to download."));
        request.destroy();
      };

      if (status >= 300 && status < 400 && response.headers.location) {
        resolve({ location: response.headers.location });
        request.destroy();
        return;
      }
      if (Number(response.headers["content-length"] ?? 0) > options.maxBytes) return tooLarge();

      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > options.maxBytes) return tooLarge();
        chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("aborted", () => fail(new Error("The response ended early.")));
      response.on("end", () => {
        decompress(Buffer.concat(chunks), response.headers["content-encoding"], options.maxBytes).then((body) => resolve({
          url: url.toString(),
          status,
          ok: status >= 200 && status < 300,
          contentType: response.headers["content-type"]?.split(";")[0].trim().toLowerCase() ?? "",
          charset: response.headers["content-type"]?.match(/charset\s*=\s*["']?([\w.:-]+)/i)?.[1].toLowerCase() ?? null,
          body,
        }), (error: NodeJS.ErrnoException) => error.code === "ERR_BUFFER_TOO_LARGE" ? tooLarge() : fail(error));
      });
    });
    request.on("error", fail);
  });
}

/** Some servers compress even though we ask them not to. The size cap also applies to the expanded body. */
function decompress(body: Buffer, encoding: string | undefined, maxOutputLength: number): Promise<Buffer> {
  const name = encoding?.trim().toLowerCase();
  if (body.length === 0 || (name !== "gzip" && name !== "x-gzip" && name !== "deflate" && name !== "br")) {
    return Promise.resolve(body);
  }
  return new Promise((resolve, reject) => {
    const done = (error: Error | null, result: Buffer) => (error ? reject(error) : resolve(result));
    if (name === "br") zlib.brotliDecompress(body, { maxOutputLength }, done);
    else zlib.unzip(body, { maxOutputLength }, done);
  });
}
