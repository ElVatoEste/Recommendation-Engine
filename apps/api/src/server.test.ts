import { afterAll, beforeAll, expect, it } from "bun:test";

let api: ReturnType<typeof Bun.spawn>;
let base = "";

beforeAll(async () => {
  const server = Bun.spawn([process.execPath, `${import.meta.dir}/server.ts`], {
    // Empty DATABASE_URL keeps the test in memory even with a .env present.
    env: { ...process.env, DATABASE_URL: "", PORT: "0" },
    stdout: "pipe",
  });
  api = server;

  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of server.stdout) {
    output += decoder.decode(chunk);
    base = output.match(/http:\/\/localhost:\d+/)?.[0] ?? "";
    if (base) break;
  }
});

afterAll(() => {
  api.kill();
});

function post(path: string, body: unknown): Promise<Response> {
  return fetch(base + path, { method: "POST", body: JSON.stringify(body) });
}

function json(response: Response): Promise<any> {
  return response.json() as Promise<any>;
}

function purchase(id: string, occurredAt?: string) {
  return {
    id,
    type: "PurchaseCreated",
    orderId: id,
    occurredAt,
    items: [{ productId: "bread", quantity: 1 }],
  };
}

async function totalEvents(): Promise<number> {
  const body = await json(await fetch(`${base}/events`));
  return body.total;
}

it("rejects invalid and far-future dates, and normalizes valid ones", async () => {
  expect((await post("/events", purchase("bad", "ayer"))).status).toBe(400);
  expect(
    (await post("/events", purchase("future", "2099-01-01T00:00:00Z"))).status,
  ).toBe(400);

  // One hour ahead is ordinary clock skew.
  const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  expect((await post("/events", purchase("soon", soon))).status).toBe(201);

  const offset = await post("/events", purchase("tz", "2026-07-04T10:00:00-06:00"));
  expect((await json(offset)).event.occurredAt).toBe("2026-07-04T16:00:00.000Z");
});

it("stores nothing from a batch with an invalid event", async () => {
  const before = await totalEvents();

  const rejected = await post("/events/batch", [purchase("b-1"), { type: "Nope" }]);
  expect(rejected.status).toBe(400);
  expect((await json(rejected)).error).toStartWith("events[1]:");
  expect(await totalEvents()).toBe(before);

  const mixed = await post("/events/batch", [purchase("b-1"), purchase("b-1")]);
  expect(mixed.status).toBe(201);
  expect(await json(mixed)).toMatchObject({ accepted: 1, duplicates: 1 });
});

it("rejects invalid numeric query parameters", async () => {
  for (const query of [
    "/recommendations/popular?limit=abc",
    "/recommendations/popular?limit=-1",
    "/recommendations/popular?limit=",
    "/recommendations/trending?windowDays=0",
    "/evaluate?k=1.5",
    "/events?limit=-1",
  ]) {
    expect((await fetch(base + query)).status).toBe(400);
  }

  expect((await fetch(`${base}/recommendations/popular?limit=1`)).status).toBe(200);
  // 0 means "all" for the event log.
  expect((await fetch(`${base}/events?limit=0`)).status).toBe(200);
});
