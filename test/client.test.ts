import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { GlpiClient, GlpiNotConfiguredError, appendSearchCriteria } from "../src/index.js";

interface MockHandler {
  (req: IncomingMessage, body: string, res: ServerResponse): void;
}

async function withMockServer(
  handler: MockHandler,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
    });
    req.on("end", () => handler(req, body, res));
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test("appendSearchCriteria serializes flat and nested OR groups", () => {
  const params = new URLSearchParams();
  appendSearchCriteria(params, [
    { field: 1, searchtype: "contains", value: "vpn" },
    {
      link: "AND",
      criteria: [
        { field: 12, searchtype: "equals", value: "2" },
        { field: 12, searchtype: "equals", value: "4", link: "OR" },
      ],
    },
  ]);

  assert.equal(params.get("criteria[0][field]"), "1");
  assert.equal(params.get("criteria[0][searchtype]"), "contains");
  assert.equal(params.get("criteria[0][value]"), "vpn");
  assert.equal(params.get("criteria[0][link]"), null);
  assert.equal(params.get("criteria[1][link]"), "AND");
  assert.equal(params.get("criteria[1][criteria][0][field]"), "12");
  assert.equal(params.get("criteria[1][criteria][0][value]"), "2");
  assert.equal(params.get("criteria[1][criteria][1][link]"), "OR");
  assert.equal(params.get("criteria[1][criteria][1][value]"), "4");
});

test("GlpiClient refuses initSession without credentials (no empty Basic auth)", async () => {
  const client = new GlpiClient({
    url: "http://127.0.0.1:9",
    version: "11",
    appToken: "app-only",
  });
  assert.equal(client.configured, false);
  await assert.rejects(() => client.getFullSession(), GlpiNotConfiguredError);
});

test("GlpiClient caches GET items, clones results, honors cache=false, and invalidates on write", async () => {
  let ticketHits = 0;
  await withMockServer(
    (req, body, res) => {
      res.setHeader("Content-Type", "application/json");
      const url = req.url ?? "";
      if (url.endsWith("/initSession")) {
        res.end(JSON.stringify({ session_token: "sess-1" }));
        return;
      }
      if (url.endsWith("/getMyProfiles")) {
        res.end(JSON.stringify({ myprofiles: [{ id: 4, name: "Super-Admin" }] }));
        return;
      }
      if (url.endsWith("/changeActiveProfile") || url.endsWith("/changeActiveEntities")) {
        res.end("true");
        return;
      }
      if (url.includes("/Ticket/42") && req.method === "GET") {
        ticketHits += 1;
        res.end(JSON.stringify({ id: 42, name: `Hit ${ticketHits}` }));
        return;
      }
      if (url.includes("/Ticket/42") && req.method === "PUT") {
        const parsed = JSON.parse(body || "{}");
        res.end(JSON.stringify({ updated: parsed }));
        return;
      }
      if (url.endsWith("/killSession")) {
        res.end("true");
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify(["ERROR_NOT_FOUND"]));
    },
    async (baseUrl) => {
      const client = new GlpiClient({
        url: baseUrl,
        version: "11",
        appToken: "app",
        userToken: "usr",
        readCacheTtlSec: 60,
      });

      const first = await client.getItem("Ticket", 42);
      first["name"] = "mutated-by-caller";
      const second = await client.getItem("Ticket", 42);
      assert.equal(second["name"], "Hit 1");
      assert.equal(ticketHits, 1);

      const bypassed = await client.getItem("Ticket", 42, undefined, { cache: false });
      assert.equal(bypassed["name"], "Hit 2");
      assert.equal(ticketHits, 2);

      await client.updateItem("Ticket", 42, { status: 5 });
      const afterWrite = await client.getItem("Ticket", 42);
      assert.equal(afterWrite["name"], "Hit 3");
      assert.equal(ticketHits, 3);

      await client.killSession();
    },
  );
});

test("GlpiClient 401 retry preserves Content-Type and re-elevates profile", async () => {
  let sessions = 0;
  let elevateCalls = 0;
  let putAttempts = 0;
  let retryContentType: string | undefined;

  await withMockServer(
    (req, _body, res) => {
      res.setHeader("Content-Type", "application/json");
      const url = req.url ?? "";
      if (url.endsWith("/initSession")) {
        sessions += 1;
        res.end(JSON.stringify({ session_token: `sess-${sessions}` }));
        return;
      }
      if (url.endsWith("/getMyProfiles")) {
        res.end(JSON.stringify({ myprofiles: [{ id: 1, name: "Self-Service" }, { id: 4, name: "Super-Admin" }] }));
        return;
      }
      if (url.endsWith("/changeActiveProfile")) {
        elevateCalls += 1;
        res.end("true");
        return;
      }
      if (url.endsWith("/changeActiveEntities")) {
        res.end("true");
        return;
      }
      if (url.includes("/Ticket/7") && req.method === "PUT") {
        putAttempts += 1;
        if (putAttempts === 1) {
          res.statusCode = 401;
          res.end(JSON.stringify(["ERROR_SESSION_TOKEN_INVALID", "expired"]));
          return;
        }
        retryContentType = req.headers["content-type"];
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (url.endsWith("/killSession")) {
        res.end("true");
        return;
      }
      res.statusCode = 404;
      res.end("[]");
    },
    async (baseUrl) => {
      const client = new GlpiClient({
        url: baseUrl,
        version: "10",
        appToken: "app",
        userToken: "usr",
      });

      const res = await client.updateItem("Ticket", 7, { name: "Updated" });
      assert.deepEqual(res, { ok: true });
      assert.equal(sessions, 2);
      assert.equal(elevateCalls, 2);
      assert.equal(putAttempts, 2);
      assert.equal(retryContentType, "application/json");

      await client.killSession();
    },
  );
});

test("GlpiClient uploadDocument sends Session-Token, App-Token and multipart body without double prefix", async () => {
  let seenUrl = "";
  let seenSession = "";
  let seenApp = "";
  let seenBody = "";

  await withMockServer(
    (req, body, res) => {
      res.setHeader("Content-Type", "application/json");
      const url = req.url ?? "";
      if (url.endsWith("/initSession")) {
        res.end(JSON.stringify({ session_token: "sess-upload" }));
        return;
      }
      if (url.endsWith("/getMyProfiles")) {
        res.end(JSON.stringify({ myprofiles: [] }));
        return;
      }
      if (url.endsWith("/changeActiveEntities")) {
        res.end("true");
        return;
      }
      if (req.method === "POST" && url.endsWith("/Document")) {
        seenUrl = url;
        seenSession = String(req.headers["session-token"] ?? "");
        seenApp = String(req.headers["app-token"] ?? "");
        seenBody = body;
        res.end(JSON.stringify({ id: 99 }));
        return;
      }
      res.end("true");
    },
    async (baseUrl) => {
      const client = new GlpiClient({
        url: baseUrl,
        version: "11",
        appToken: "app-doc",
        userToken: "usr-doc",
        autoElevateProfile: false,
        activeEntityId: null,
      });

      const out = await client.uploadDocument("Rapport", "rapport.txt", Buffer.from("hello world"), "text/plain");
      assert.deepEqual(out, { id: 99 });
      assert.equal(seenUrl, "/api.php/v1/Document");
      assert.equal(seenSession, "sess-upload");
      assert.equal(seenApp, "app-doc");
      assert.match(seenBody, /uploadManifest/);
      assert.match(seenBody, /hello world/);

      await client.killSession();
    },
  );
});
