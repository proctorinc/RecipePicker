import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assertPublicUrl, isPublicIpAddress, safeFetch } from "@/lib/server/safe-fetch";

let server: http.Server;
let base: string;
const allowLocal = (address: string) => address === "127.0.0.1" || isPublicIpAddress(address);
const options = { maxBytes: 1_000, timeoutMs: 2_000, isAllowedAddress: allowLocal };

beforeAll(async () => {
  server = http.createServer((request, response) => {
    if (request.url === "/ok") return response.writeHead(200, { "content-type": "image/PNG; charset=x" }).end("hello");
    if (request.url === "/redirect") return response.writeHead(302, { location: "/ok" }).end();
    if (request.url === "/metadata") return response.writeHead(302, { location: "http://169.254.169.254/latest" }).end();
    if (request.url === "/file") return response.writeHead(302, { location: "file:///etc/passwd" }).end();
    if (request.url === "/loop") return response.writeHead(302, { location: "/loop" }).end();
    if (request.url === "/big") {
      response.writeHead(200);
      const timer = setInterval(() => response.write("x".repeat(400)), 2);
      response.on("close", () => clearInterval(timer));
      return;
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("isPublicIpAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::", "not-an-ip",
  ])("rejects %s", (address) => expect(isPublicIpAddress(address)).toBe(false));

  it.each(["8.8.8.8", "151.101.0.84", "2606:4700::1111"])("accepts %s", (address) => {
    expect(isPublicIpAddress(address)).toBe(true);
  });
});

describe("safeFetch", () => {
  it("downloads and follows redirects", async () => {
    const result = await safeFetch(`${base}/redirect`, options);
    expect(result).toMatchObject({ ok: true, status: 200, contentType: "image/png", url: `${base}/ok` });
    expect(result.body.toString()).toBe("hello");
  });

  it("rejects private hosts, including through DNS and odd spellings", async () => {
    const strict = { maxBytes: 1_000, timeoutMs: 2_000 };
    for (const url of [`${base}/ok`, "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", base.replace("127.0.0.1", "localhost")]) {
      await expect(safeFetch(url, strict)).rejects.toThrow("can't be used");
    }
    await expect(assertPublicUrl("http://localhost/")).rejects.toThrow("can't be used");
    await expect(assertPublicUrl("ftp://example.com/")).rejects.toThrow("http or https");
  });

  it("checks every redirect", async () => {
    await expect(safeFetch(`${base}/metadata`, options)).rejects.toThrow("can't be used");
    await expect(safeFetch(`${base}/file`, options)).rejects.toThrow("http or https");
    await expect(safeFetch(`${base}/loop`, options)).rejects.toThrow("too many times");
  });

  it("stops at the size cap and the timeout", async () => {
    await expect(safeFetch(`${base}/big`, options)).rejects.toThrow("too large");
    await expect(safeFetch(`${base}/never`, { ...options, timeoutMs: 100 })).rejects.toThrow("couldn't download");
  });
});
