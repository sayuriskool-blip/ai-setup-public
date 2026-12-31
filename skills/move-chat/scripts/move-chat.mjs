#!/usr/bin/env node
// Moves a T3 Code chat to another project on this computer, once the chat is free.
// Usage: node move-chat.mjs <projectId> [threadId]   (threadId defaults to the calling chat)
//
// Uses T3 Code's internal "threads.moveWorkspace" call, so a T3 Code update can break it.
// How to make that call was learned from github.com/Microck/t3-repo-companion (MIT).
// Needs Node 22 or newer. Installs nothing.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const WAIT_HOURS = 6; // how long a busy chat may keep us waiting
const KEY_TTL = "20s"; // the key ends by itself after this, even if cancelling it fails
const KEY_USE_MS = 8000;
const ANSWER_MS = 8000;
const OUTDATED = "A T3 Code update may have changed how moving works, so this script needs a fix.";
const FREE = new Set(["idle", "completed", "failed", "interrupted", "cancelled", "rolled_back"]);
const BUSY = /current work before moving|still saving a checkpoint/i;
const PROJECT_ID = /^(mcp:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const args = process.argv.slice(2);
const isWorker = args[0] === "--worker";
if (isWorker) args.shift();
const projectId = args[0];
const threadId = args[1] || process.env.T3CODE_THREAD_ID;
// The worker gets these from the first run, because it doesn't share its environment.
const HOME = args[2] || process.env.T3CODE_HOME || join(homedir(), ".t3");
const LOG = args[3] || join(tmpdir(), "move-chat.log");
const JOB = args[4] || `move-chat.${Date.now()}`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (text) => {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} chat ${threadId} -> project ${projectId}: ${text}\n`);
  } catch {
    // a full disk or locked file must not stop the move or the clean-up
  }
};

// If the owner changes their mind before the chat has moved, only the last request counts.
function replaced() {
  try {
    const asked = readFileSync(LOG, "utf8").split("\n")
      .filter((line) => line.includes(` chat ${threadId} -> `) && line.includes(": ASKED "));
    return asked.length > 0 && !asked.at(-1).endsWith(` ${JOB}`);
  } catch {
    return false;
  }
}

function runtime() {
  try {
    return JSON.parse(readFileSync(join(HOME, "userdata", "server-runtime.json"), "utf8"));
  } catch {
    throw new Error("T3 Code does not seem to be running on this computer.");
  }
}

// T3 Code's own command-line program: the background service has one per version, the desktop
// app puts one in .t3/bin, and the installer puts one in .local/bin.
function findT3() {
  const windows = process.platform === "win32";
  const program = [
    join(HOME, "runtime", "versions", String(runtime().serverVersion), windows ? "t3.exe" : "t3"),
    join(HOME, "bin", windows ? "t3.cmd" : "t3"),
    join(homedir(), ".local", "bin", windows ? "t3.cmd" : "t3"),
  ].find((path) => existsSync(path));
  if (!program) throw new Error("Could not find the t3 program on this computer.");
  return program;
}

// Never put this program's output in an error: it can hold the key.
function t3(...rest) {
  const program = findT3();
  const options = {
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, T3CODE_HOME: HOME },
  };
  // Windows only starts .cmd files through a shell, which needs the quotes.
  const { status, stdout } = program.endsWith(".cmd")
    ? spawnSync([program, ...rest].map((word) => `"${word}"`).join(" "), { ...options, shell: true })
    : spawnSync(program, rest, options);
  if (status !== 0) throw new Error(`"t3 ${rest.slice(0, 3).join(" ")}" failed.`);
  return stdout;
}

const isFree = () => {
  try {
    return FREE.has(readChat().status);
  } catch {
    return false; // one failed look should not end the wait
  }
};
const readChat = () => JSON.parse(t3("thread", "show", threadId, "--messages", "1", "--json")).thread;

function requestMove(token) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${runtime().port}/ws?orchestrationProtocol=2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const finish = (settle, value) => {
      clearTimeout(timer);
      settle(value);
      socket.close();
    };
    const timer = setTimeout(() => finish(reject, new Error(`T3 Code did not answer. ${OUTDATED}`)), ANSWER_MS);
    socket.onerror = () => finish(reject, new Error("Could not connect to T3 Code."));
    socket.onclose = () => finish(reject, new Error("T3 Code closed the connection."));
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          _tag: "Request",
          id: "1",
          tag: "threads.moveWorkspace",
          payload: { threadId, target: { type: "project", projectId } },
          headers: [],
        }),
      );
    socket.onmessage = ({ data }) => {
      let frame;
      try {
        frame = JSON.parse(data);
      } catch {
        return finish(reject, new Error("T3 Code sent an answer this script can't read."));
      }
      if (frame._tag === "Ping") return socket.send('{"_tag":"Pong"}');
      if (frame._tag !== "Exit") return;
      if (frame.exit._tag === "Success") return finish(resolve, frame.exit.value);
      if (/Unknown request tag/.test(data)) return finish(reject, new Error(OUTDATED));
      const reason = JSON.stringify(frame.exit).match(/"message":"((?:[^"\\]|\\.)*)"/)?.[1];
      finish(reject, new Error(reason ?? JSON.stringify(frame.exit)));
    };
  });
}

// Makes a key, tries the move, always cancels the key. Returns false if the chat was still busy.
async function moveWithKey() {
  const issued = t3("auth", "session", "issue", "--json", "--label", "move-chat", "--ttl", KEY_TTL,
    "--scope", "orchestration:operate");
  let key;
  try {
    key = JSON.parse(issued);
  } catch {
    throw new Error("Could not read the temporary key."); // the original error could quote the key
  }
  try {
    const until = Date.now() + KEY_USE_MS;
    for (;;) {
      try {
        const moved = await requestMove(key.token);
        if (moved.projectId !== projectId) throw new Error("It landed in the wrong project.");
        log("MOVED");
        return true;
      } catch (error) {
        if (!BUSY.test(error.message)) throw error;
        if (Date.now() > until) return false;
        await sleep(1000);
      }
    }
  } finally {
    try {
      t3("auth", "session", "revoke", key.sessionId);
      log("temporary key cancelled");
    } catch {
      log(`could not cancel the temporary key; it ends by itself within ${KEY_TTL}`);
    }
  }
}

async function work() {
  // Counted from the request, so a worker that macOS starts again after a crash still stops in time.
  const asked = Number(JOB.split(".").pop());
  while (Date.now() < asked + WAIT_HOURS * 3600000) {
    if (replaced()) return log("DROPPED: a newer request for this chat replaced this one");
    if (isFree() && !replaced() && (await moveWithKey())) return;
    // Each look makes "t3 thread show" create and cancel a key of its own, so look less and less often.
    await sleep(Math.min(Math.max((Date.now() - asked) / 15, 4000), 120000));
  }
  throw new Error(`The chat was still busy after ${WAIT_HOURS} hours.`);
}

// When a chat moves, T3 Code stops everything that chat started. So the worker is started by
// Windows or macOS itself, or it would be stopped before it can cancel the key.
function startWorker() {
  const command = [process.execPath, fileURLToPath(import.meta.url), "--worker", projectId, threadId, HOME, LOG, JOB];
  const windowsScript = `
    $hidden = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
      CommandLine = $env:MOVE_CHAT_COMMAND; ProcessStartupInformation = $hidden }
    if ($made.ReturnValue -ne 0) { exit 1 }`;
  const { status } =
    process.platform === "win32"
      ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsScript], {
          env: { ...process.env, MOVE_CHAT_COMMAND: command.map((word) => `"${word}"`).join(" ") },
          stdio: "ignore",
          windowsHide: true,
        })
      : spawnSync("launchctl", ["submit", "-l", JOB, "--", ...command], { stdio: "ignore" });
  if (status !== 0) throw new Error("Could not start the part that waits for the chat to be free.");
}

function start() {
  if (!PROJECT_ID.test(projectId ?? "")) {
    throw new Error("Give the project's id, not its name. Find it with the t3_project_list tool.");
  }
  if (!threadId) throw new Error("Give the chat's id: this is not running inside a T3 Code chat.");
  if (!/^[\w:.-]+$/.test(threadId)) throw new Error("That is not a chat id.");
  if (typeof WebSocket === "undefined") throw new Error("This needs Node 22 or newer.");
  findT3();
  let chat;
  try {
    chat = readChat();
  } catch {
    throw new Error("Could not find that chat on this computer. If your commands run in a sandbox, run this outside it.");
  }
  log(`ASKED ${JOB}`); // also stops an earlier request that is still waiting
  if (chat.projectId === projectId) return console.log(`"${chat.title}" is already in that project.`);
  startWorker();
  // What the agent has to know is said here, so the skill's text can stay short.
  console.log(threadId === process.env.T3CODE_THREAD_ID
    ? "This chat will move right after your reply. End the reply by saying so; don't wait for it or say it has moved."
    : `"${chat.title}" will move once it is free, if that is within ${WAIT_HOURS} hours. Tell the owner; don't wait for it.`);
  console.log(`Files it made stay in the old folder, and anything it left on in the background stops. If it doesn't move, the reason is in ${LOG}`);
}

try {
  if (isWorker) await work();
  else start();
} catch (error) {
  if (isWorker) log(`FAILED: ${error.message} The owner can do it by hand: the chat's menu, "Move to project…".`);
  else console.error(error.message);
  process.exitCode = 1;
}
if (isWorker) {
  // macOS would start a finished job again, so take it off the list. This also ends the worker.
  if (process.platform === "darwin") spawnSync("launchctl", ["remove", JOB], { stdio: "ignore" });
  process.exit(); // don't linger on a socket that is slow to close
}
