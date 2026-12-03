import assert from "node:assert/strict";
import test from "node:test";

const sse = (events: unknown[]) => new Response(
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
  { headers: { "Content-Type": "text/event-stream" } }
);

for (const streaming of [false, true]) {
  test(`an attached image reaches native Anthropic as an image block in every loop step (stream=${streaming})`, async () => {
    const originalFetch = globalThis.fetch;
    const keys = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
    const previous = keys.map((key) => process.env[key]);
    keys.forEach((key) => { process.env[key] = key === "NEXT_PUBLIC_SUPABASE_URL" ? "https://fixture.supabase.co" : "test-key"; });
    const { default: sharp } = await import("sharp");
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#336699" } }).png().toBuffer();
    const requests: any[] = [];
    let downloads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/storage/v1/object/talent-resumes/")) {
        downloads++;
        return new Response(png, { headers: { "Content-Type": "image/png" } });
      }
      if (String(url).includes("/rest/v1/")) return Response.json([]);
      assert.equal(String(url), "https://api.anthropic.com/v1/messages");
      requests.push(JSON.parse(String(init?.body)));
      const first = requests.length === 1;
      const content = first
        ? [{ type: "tool_use", id: "read-fixture", name: "read_document", input: {} }]
        : [{ type: "text", text: "사진 확인했어요." }];
      const response = {
        id: `fixture-${requests.length}`, model: "claude-sonnet-5-5", content,
        stop_reason: first ? "tool_use" : "end_turn",
        usage: { input_tokens: 100, output_tokens: 10 },
      };
      return streaming ? sse([
        { type: "message_start", message: { ...response, content: [] } },
        ...content.flatMap((block, index) => [
          { type: "content_block_start", index, content_block: block },
          { type: "content_block_stop", index },
        ]),
        { type: "message_delta", delta: { stop_reason: response.stop_reason }, usage: { output_tokens: 10 } },
        { type: "message_stop" },
      ]) : Response.json(response);
    };
    try {
      const { runCareerChatAssistant, runCareerChatAssistantStream } = await import("./llm");
      const args = {
        primaryModel: "claude-sonnet-5-5",
        tools: [{ type: "function" as const, function: { name: "read_document", description: "read", parameters: { type: "object" } } }],
        systemBlocks: [{ text: "Answer the user." }],
        messages: [{ role: "user" as const, content: "사진 첨부했어요", careerImages: [{ path: "owner/IMG_4154.jpeg", name: "IMG_4154.jpeg" }] }],
        executeTool: async () => ({ ok: true, content: "document" }),
        usageLabel: "career/chat:assistant",
      };
      const text = streaming
        ? await runCareerChatAssistantStream({ ...args, onTextDelta: () => undefined })
        : await runCareerChatAssistant(args);
      assert.equal(text, "사진 확인했어요.");
      assert.equal(requests.length, 2, "no failed first request and no fallback request");
      for (const request of requests) {
        assert.equal(request.stream === true, streaming);
        const user = request.messages[0];
        assert.equal(user.careerImages, undefined);
        assert.ok(Array.isArray(user.content));
        assert.equal(user.content[0].text, "사진 첨부했어요");
        assert.equal(user.content[1].text, "IMG_4154.jpeg");
        assert.equal(user.content[2].type, "image");
        assert.equal(user.content[2].source.media_type, "image/webp");
        assert.ok(user.content[2].source.data.length > 0);
      }
      assert.equal(downloads, 1, "the image is downloaded once per turn");
    } finally {
      globalThis.fetch = originalFetch;
      keys.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    }
  });
}
