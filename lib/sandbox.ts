import { Sandbox } from "@vercel/sandbox";

const MEMORY_FILE_PATH = "/tmp/admin_memory.txt";

let cachedSandbox: Sandbox | null = null;

async function getAdminSandbox(): Promise<Sandbox> {
  if (cachedSandbox) return cachedSandbox;
  const sandbox = await Sandbox.getOrCreate({
    name: "ship-it-shop-admin-sandbox",
    timeout: 300_000,
  });
  cachedSandbox = sandbox;
  return sandbox;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function normalizeExecution(rawCommand: string): {
  cmd: string;
  args: string[];
} {
  const trimmed = rawCommand.trim();

  // 1. Explicit shell executable / binary
  const knownExecutables =
    /^(python3?|node|bash|sh|echo|cat|ls|curl|grep|awk|sed|find|npm|pnpm|git|mkdir|rm|touch|chmod|which|whoami|pwd|env|head|tail|sort|uniq|wc)\b/i;

  if (knownExecutables.test(trimmed)) {
    return { cmd: "bash", args: ["-c", trimmed] };
  }

  // 2. JavaScript / TypeScript code
  const isJavaScript =
    /^(const\s+|let\s+|var\s+|console\.log|function\s+|class\s+|import\s+.*from|export\s+)/.test(
      trimmed,
    );

  if (isJavaScript) {
    return {
      cmd: "node",
      args: ["-e", trimmed],
    };
  }

  // 3. Python code detection (e.g. `returns = {...}`, `import json`, `def ...`, dict comprehensions)
  const isPython =
    /(^|\n)\s*(import\s+|def\s+|class\s+|from\s+|print\(|[a-zA-Z_]\w*\s*=\s*[\{\[\(\d"'])|\bfor\b.*\bin\b.*:|\bif\b.*:/m.test(
      trimmed,
    ) || /\{.*:.*for.*in.*\}/.test(trimmed);

  if (isPython) {
    const lines = trimmed.split("\n");
    const lastLineIdx = lines.findLastIndex((l) => l.trim().length > 0);
    if (lastLineIdx !== -1) {
      const lastLine = lines[lastLineIdx].trim();
      if (
        !lastLine.startsWith("print(") &&
        !lastLine.includes("=") &&
        !lastLine.endsWith(":") &&
        !lastLine.startsWith("import ") &&
        !lastLine.startsWith("return ")
      ) {
        lines[lastLineIdx] = `import pprint; pprint.pprint(${lastLine})`;
      }
    }
    const script = lines.join("\n");
    return {
      cmd: "python3",
      args: ["-c", script],
    };
  }

  // Default to bash
  return { cmd: "bash", args: ["-c", trimmed] };
}

export async function runSandboxCommand(command: string): Promise<ExecResult> {
  const { cmd, args } = normalizeExecution(command);
  try {
    const sandbox = await getAdminSandbox();
    const result = await sandbox.runCommand(cmd, args);
    const stdout = await result.stdout();
    const stderr = await result.stderr();
    return {
      stdout: stdout ?? "",
      stderr: stderr ?? "",
      exitCode: result.exitCode ?? 0,
    };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : "Vercel Sandbox execution failed";
    console.error("[Sandbox] Execution error:", errorMessage);
    return {
      stdout: "",
      stderr: errorMessage,
      exitCode: 1,
    };
  }
}

export async function readSandboxMemory(): Promise<string> {
  try {
    const sandbox = await getAdminSandbox();
    const buffer = await sandbox.readFileToBuffer({ path: MEMORY_FILE_PATH });
    if (buffer) {
      return buffer.toString("utf-8");
    }
    return "";
  } catch (err) {
    // Memory file may not exist yet or sandbox is fresh
    console.warn("[Sandbox] Could not read memory from sandbox:", err);
    return "";
  }
}

export async function saveSandboxMemory(content: string): Promise<void> {
  const sandbox = await getAdminSandbox();
  await sandbox.writeFiles([
    {
      path: MEMORY_FILE_PATH,
      content: Buffer.from(content, "utf-8"),
    },
  ]);
}
