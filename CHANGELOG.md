# Changelog & Release Notes

All notable changes and reviewer requirement fixes for the Vercel AI Agent & Workflow Certification are documented below.

---

## [1.1.0] - 2026-12-01

### Summary of Changes
This release addresses all 6 core review requirements covering Vercel Workflow runtime integration, durable workflow steps, resumable streaming, secure sandbox isolation, memory persistence, back-office API schema alignment, and product search bounding.

---

### 1. Vercel Workflow Runtime & Workflow Integration (Core Requirement 8.3)
- **Next.js Workflow Runtime Enabled**: Wrapped Next.js configuration with `withWorkflow()` in [`next.config.mjs`](next.config.mjs:21) to activate the `"use workflow"` and `"use step"` compiler transform.
- **Workflow-Driven Chat Routes**: Converted both shopper chat ([`app/api/chat/route.ts`](app/api/chat/route.ts:11)) and admin chat ([`app/api/admin/chat/route.ts`](app/api/admin/chat/route.ts:16)) to execute through durable `"use workflow"` functions (`shoppingChatWorkflow` and `adminChatWorkflow`) via `start(workflow, args)`.
- **Durable Order Returns**: Updated `returnOrderTool` in [`lib/tools.ts`](lib/tools.ts:258) to trigger the durable `processReturnWorkflow` pipeline via `start(processReturnWorkflow, ...)` and await `run.returnValue` rather than invoking store APIs directly.

### 2. Durable Workflows & Resumable Streaming (Requirements 4.6–4.8)
- **Tool Executions as Durable Steps**: Refactored all tool actions in [`lib/tools.ts`](lib/tools.ts:36) into discrete sub-functions annotated with `"use step"` (`searchProductsStep`, `getCategoriesStep`, `getProductDetailsStep`, `getSupportTicketsStep`, `getReturnsHistoryStep`, `getInventoryStockStep`, `getSalesAnalyticsStep`, `runBashStep`, `saveMemoryStep`, `getMemoryStep`). Completed tool executions are stored in the workflow event log and never re-executed on retries.
- **Run ID Exposure**: Chat endpoints return the workflow execution ID via the `x-workflow-run-id` HTTP response header.
- **Resumable Stream Endpoint**: Implemented [`app/api/chat/[id]/stream/route.ts`](app/api/chat/[id]/stream/route.ts:6) and [`app/api/admin/chat/[id]/stream/route.ts`](app/api/admin/chat/[id]/stream/route.ts:1) accepting `startIndex`, retrieving the active run via `getRun(id)`, and returning `createUIMessageStreamResponse` with `x-workflow-stream-tail-index`.
- **Stream Transformation**: Applied `createModelCallToUIChunkTransform()` from `@ai-sdk/workflow` to convert raw `ModelCallStreamPart` streams into standard `UIMessageChunk` parts for client consumption.
- **Client Reconnection on Refresh**: Configured `WorkflowChatTransport` with `resume: Boolean(activeRunId)` in [`components/agent-chat.tsx`](components/agent-chat.tsx:42) and [`components/admin-agent-chat.tsx`](components/admin-agent-chat.tsx:55), storing active run IDs in `localStorage` and reconnecting to in-flight streams upon page refresh.

### 3. Sandbox Isolation & Secrets Protection (Requirements 6.2, 8.6)
- **Removed App Server Execution Fallback**: Completely removed `node:child_process`, `execAsync`, `node:fs/promises`, and local `.admin-memory.txt` files from [`lib/sandbox.ts`](lib/sandbox.ts:82).
- **Enforced Isolated Sandbox**: `bashTool` and `runSandboxCommand` strictly execute commands inside the remote Vercel Sandbox (`sandbox.runCommand(cmd, args)`). If the sandbox is unreachable, execution immediately fails with an error and never falls back to the host application server, protecting server credentials and environment variables.

### 4. Admin Memory Persistence (Requirement 7.1)
- **Buffer-Based File Content Retrieval**: Fixed `readSandboxMemory()` in [`lib/sandbox.ts`](lib/sandbox.ts:106) to call `sandbox.readFileToBuffer({ path: MEMORY_FILE_PATH })` and decode the UTF-8 buffer directly, replacing the previous bug where calling `.toString()` on a `ReadableStream` returned `"[object Object]"`.
- **Run Initialization**: In [`app/api/admin/chat/route.ts`](app/api/admin/chat/route.ts:14), persistent context is read from the shared sandbox once at the start of each admin run and injected into the agent instructions.

### 5. Back-Office Filter Enums Alignment (Requirements 5.4, 5.5)
- **Support Tickets Filters (`getSupportTicketsTool`)**:
  - `priority`: Updated from `["low", "medium", "high", "urgent"]` to `["low", "normal", "high", "urgent"]` to match the back-office API's `"normal"` priority.
  - `category`: Replaced mismatched values with the exact backend categories: `["shipping", "returns", "product_quality", "sizing", "billing", "payment", "account", "other"]`.
- **Returns History Filters (`getReturnsHistoryTool`)**:
  - `status`: Aligned to backend lifecycle statuses: `["pending", "processing", "completed"]`.
  - `decision`: Aligned to backend decisions: `["approved", "rejected", "needs_info"]`.

### 6. Bounded Catalog Search & Tool Disambiguation (Requirements 2.1, 2.6)
- **Bounded Result Limit**: Capped `searchProducts` in [`lib/tools.ts`](lib/tools.ts:36) to a default of 4 items and a strict maximum ceiling of 6 items (`Math.min(Math.max(params.limit ?? 4, 1), 6)`).
- **Compact Payloads**: Projected search results to include only essential fields (`id`, `name`, `slug`, `price`, `currency`, `category`, primary image, truncated description), preventing unbounded API objects from bloating the model context.
- **Tool Delineation**:
  - `searchProductsTool`: Clearly documented for searching/browsing multiple items or category queries.
  - `getProductDetailsTool`: Clearly documented for fetching complete details and live stock inventory for a single known product ID or slug.
- **Catalog Browsing Guidelines**: Updated `SHOPPING_AGENT_INSTRUCTIONS` in [`lib/workflows/chat-flow.ts`](lib/workflows/chat-flow.ts:10) to guide the model when asked open-ended queries like *"show me all products"*, presenting categories and a small sample rather than dumping exhaustive text lists.
