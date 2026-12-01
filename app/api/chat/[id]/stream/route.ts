import { createUIMessageStreamResponse } from "ai";
import { createModelCallToUIChunkTransform } from "@ai-sdk/workflow";
import { getRun } from "workflow/api";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const { searchParams } = new URL(request.url);

  // Client provides the last chunk index they received
  const startIndexParam = searchParams.get("startIndex");
  const parsedIndex = startIndexParam ? parseInt(startIndexParam, 10) : undefined;
  const uiStartIndex =
    parsedIndex !== undefined && Number.isSafeInteger(parsedIndex) && parsedIndex >= 0
      ? parsedIndex
      : 0;

  // Retrieve existing run and resume its stream from beginning for transformation
  const run = getRun(id);
  const readable = run.getReadable();

  // Provide the stream's tail index so the transport can resolve
  // negative startIndex values into absolute positions for retries.
  const tailIndex = await readable.getTailIndex();

  const uiStream = readable.pipeThrough(
    createModelCallToUIChunkTransform({ uiStartIndex }),
  );

  return createUIMessageStreamResponse({
    stream: uiStream as any,
    headers: {
      "x-workflow-stream-tail-index": String(tailIndex),
    },
  });
}
