/**
 * Asks Claude the buyer questions the way a person would: Claude Code in print mode, from an empty
 * folder, with every customization off (no CLAUDE.md, skills, plugins or MCP servers), a plain
 * chat-assistant system prompt and web search as its only tool. It runs on the user's own Claude
 * Code sign-in, so there is no API key. Each answer keeps the searches, the pages they returned
 * and the pages the answer cites.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseStream } from "./answers.mjs";

export const ASSISTANT_PROMPT =
  "You are a helpful assistant in a chat app. Answer the person's question the way you normally would, with specific products and a clear recommendation when they ask for one. Search the web when current information helps. After the answer, list the URLs you relied on under a line that says Sources:";

/**
 * @param {string} question
 * @param {{ model?: string, timeoutMs?: number, bin?: string }} [opts]
 * @returns {Promise<import("./answers.mjs").Answer>}
 */
export async function askClaude(question, opts = {}) {
  const { model, timeoutMs = 240_000, bin = process.env.SHIPCITE_CLAUDE_BIN || "claude" } = opts;
  const cwd = await mkdtemp(join(tmpdir(), "shipcite-ask-"));
  const args = [
    "-p",
    question,
    "--safe-mode",
    "--tools",
    "WebSearch",
    "--allowedTools",
    "WebSearch",
    "--no-session-persistence",
    "--permission-prompts",
    "none",
    "--system-prompt",
    ASSISTANT_PROMPT,
    "--output-format",
    "stream-json",
    "--verbose",
    ...(model ? ["--model", model] : []),
  ];
  const askedAt = new Date().toISOString();
  try {
    const { stdout, stderr, code, error } = await run(bin, args, cwd, timeoutMs);
    if (error) return { question, engine: "claude", answer: "", searches: [], read: [], cited: [], askedAt, error };
    const parsed = parseStream(stdout);
    if (!parsed.answer && code !== 0) parsed.error = (stderr.trim().split("\n").slice(-3).join(" ") || `claude exited with code ${code}`).slice(0, 300);
    return { question, engine: "claude", askedAt, ...parsed };
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

/** @returns {Promise<{ stdout: string, stderr: string, code: number | null, error?: string }>} */
function run(bin, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(bin, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: "shipcite-ask" } });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({ stdout, stderr, code: null, error: `no answer within ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      const code = /** @type {NodeJS.ErrnoException} */ (err).code;
      finish({ stdout, stderr, code: null, error: code === "ENOENT" ? `"${bin}" was not found. Install Claude Code (https://claude.com/claude-code) and sign in, or answer the questions by hand with the paste pack.` : err.message });
    });
    child.on("close", (code) => finish({ stdout, stderr, code }));
  });
}

/**
 * Asks every question, a few at a time, in question order.
 * @param {string[]} questions
 * @param {{ concurrency?: number, model?: string, onAnswer?: (a: import("./answers.mjs").Answer, done: number, total: number) => void }} [opts]
 */
export async function askAll(questions, opts = {}) {
  const { concurrency = 3, onAnswer } = opts;
  /** @type {import("./answers.mjs").Answer[]} */
  const out = new Array(questions.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < questions.length) {
      const i = next++;
      const a = { ...(await askClaude(questions[i], opts)), n: i + 1 };
      out[i] = a;
      done++;
      onAnswer?.(a, done, questions.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, questions.length)) }, worker));
  return out;
}
