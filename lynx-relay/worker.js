// LYNX MCP relay: lets an MCP client on the internet (e.g. Claude) reach LYNX for iOS, which only makes outgoing
// HTTPS requests. One Durable Object per app token holds the requests until the app fetches them.
//
//   POST /mcp/<token>               the MCP client (Streamable HTTP, JSON responses)
//   GET  /app/<token>/poll          the app: waits up to 25 s for the next request (204: none)
//   POST /app/<token>/reply/<id>    the app: the answer (X-Lynx-Status: 200 / 202 / 400)

const TOKEN = /^[0-9a-f]{32}$/;

export default {
  async fetch(request, env) {
    const parts = new URL(request.url).pathname.split("/").filter(Boolean);
    const token = parts[1] || "";
    if (!(parts[0] === "mcp" || parts[0] === "app") || !TOKEN.test(token))
      return new Response("LYNX MCP relay\n", { status: 404 });
    return env.PIPE.get(env.PIPE.idFromName(token)).fetch(request);
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));
const rpcError = (status, message) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });

export class Pipe {
  constructor() {
    this.queue = [];          // requests no poll has taken yet
    this.pollers = [];        // polls waiting for a request
    this.answers = new Map(); // request id -> resolver of the client's request
    this.lastPoll = 0;
  }

  async fetch(request) {
    const parts = new URL(request.url).pathname.split("/").filter(Boolean);
    if (parts[0] === "mcp") return this.client(request);
    if (parts[2] === "poll" && request.method === "GET") return this.poll();
    if (parts[2] === "reply" && parts[3] && request.method === "POST") return this.reply(parts[3], request);
    return new Response(null, { status: 405 });
  }

  async client(request) {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
    if (Date.now() - this.lastPoll > 60000)
      return rpcError(503, "LYNX is not connected to the relay (is the app open?)");
    const body = await request.text();
    if (body.length > 1_000_000) return rpcError(413, "Request too large");
    const item = { id: crypto.randomUUID(), body };
    const answered = new Promise((resolve) => this.answers.set(item.id, resolve));
    this.deliver(item);
    const answer = await Promise.race([answered, sleep(120000)]);
    this.answers.delete(item.id);
    this.queue = this.queue.filter((q) => q !== item);
    if (answer === null) return rpcError(504, "LYNX did not answer in time");
    if (answer.status === 202) return new Response(null, { status: 202 });
    return new Response(answer.body, { status: answer.status, headers: { "content-type": "application/json" } });
  }

  deliver(item) {
    while (this.pollers.length) {
      const poller = this.pollers.shift();
      if (!poller.done) {
        poller.done = true;
        poller.resolve(item);
        return;
      }
    }
    this.queue.push(item);
  }

  async poll() {
    this.lastPoll = Date.now();
    let item = this.queue.shift();
    if (!item) {
      const poller = { done: false };
      const got = new Promise((resolve) => (poller.resolve = resolve));
      this.pollers.push(poller);
      item = await Promise.race([got, sleep(25000)]);
      if (!poller.done) {
        poller.done = true;
        item = null;
      }
      this.lastPoll = Date.now();
    }
    if (!item) return new Response(null, { status: 204 });
    return new Response(item.body, { status: 200, headers: { "content-type": "application/json", "x-lynx-request": item.id } });
  }

  async reply(id, request) {
    const body = await request.text();
    const status = parseInt(request.headers.get("x-lynx-status") || "200", 10);
    const resolve = this.answers.get(id);
    if (resolve) resolve({ status: [200, 202, 400].includes(status) ? status : 200, body });
    return new Response(null, { status: resolve ? 204 : 410 });
  }
}
