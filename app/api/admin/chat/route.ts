import { createUIMessageStreamResponse, type UIMessage } from "ai";
import { createModelCallToUIChunkTransform } from "@ai-sdk/workflow";
import { start } from "workflow/api";
import { adminChatWorkflow } from "@/lib/workflows/admin-chat-flow";
import { readSandboxMemory } from "@/lib/sandbox";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { messages }: { messages: UIMessage[] } = await req.json();

    // Read persistent context from shared sandbox memory once at the start of each admin run
    const memory = await readSandboxMemory();

    const run = await start(adminChatWorkflow, [messages, memory]);

    return createUIMessageStreamResponse({
      stream: run.readable.pipeThrough(createModelCallToUIChunkTransform()) as any,
      headers: {
        "x-workflow-run-id": run.runId,
      },
    });
  } catch (error) {
    console.error("[api/admin/chat] Error starting admin chat workflow:", error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Internal Server Error",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}
