#!/usr/bin/env node
/**
 * Process helper for the cPanel deploy scripts (no root, no systemd, no
 * Passenger). Plain Node + /proc only — no lsof/ss/fuser dependency, since a
 * shared-hosting account may not have them.
 *
 *   node proc.js listeners <port>            PIDs of THIS user's processes listening on <port>
 *   node proc.js info <pid>                  JSON: pid, ppid, uid, cwd, argv
 *   node proc.js belongs <pid> <dir>...      exit 0 if the process runs from (cwd/argv) one of <dir>
 *   node proc.js snapshot <pid> <file>       save argv/env/cwd so the process can be relaunched (rollback)
 *   node proc.js relaunch <file> <log> <pidfile>   relaunch a snapshot, detached
 *   node proc.js start <pidfile> <log> <cwd> -- <cmd> [args...]
 *                                            start a detached process (inherits the current env)
 *   node proc.js alive <pid>                 exit 0 if the process exists and belongs to this user
 *
 * Nothing here ever signals a process: stopping is done by the shell scripts,
 * only after `belongs` confirmed the PID is this application's.
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MY_UID = process.getuid();

function readSafe(file) {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

function procUid(pid) {
  const status = readSafe(`/proc/${pid}/status`);
  if (!status) return null;
  const match = /^Uid:\s+(\d+)/m.exec(status.toString());
  return match ? Number(match[1]) : null;
}

function listenInodes(port) {
  const inodes = new Set();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    const content = readSafe(file);
    if (!content) continue;
    for (const line of content.toString().split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10) continue;
      const localPort = parseInt(cols[1].split(":")[1], 16);
      const state = cols[3];
      if (localPort === port && state === "0A") inodes.add(cols[9]);
    }
  }
  return inodes;
}

function listeners(port) {
  const inodes = listenInodes(port);
  const pids = new Set();
  if (inodes.size === 0) return { pids: [], inUse: false };
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry) || procUid(entry) !== MY_UID) continue;
    let fds;
    try {
      fds = fs.readdirSync(`/proc/${entry}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link;
      try {
        link = fs.readlinkSync(`/proc/${entry}/fd/${fd}`);
      } catch {
        continue;
      }
      const m = /^socket:\[(\d+)\]$/.exec(link);
      if (m && inodes.has(m[1])) pids.add(Number(entry));
    }
  }
  return { pids: [...pids], inUse: true };
}

function info(pid) {
  const argv = (readSafe(`/proc/${pid}/cmdline`) || Buffer.alloc(0)).toString().split("\0").filter(Boolean);
  let cwd = null;
  try {
    cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    /* not ours or gone */
  }
  const stat = (readSafe(`/proc/${pid}/stat`) || "").toString();
  const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) || null;
  return { pid: Number(pid), ppid, uid: procUid(pid), cwd, argv };
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function belongs(pid, dirs) {
  const p = info(pid);
  if (p.uid !== MY_UID) return false;
  const candidates = [p.cwd, ...p.argv.filter((a) => a.startsWith("/"))].filter(Boolean);
  return dirs.some((dir) => candidates.some((c) => isInside(c, dir)));
}

function openLog(log) {
  fs.mkdirSync(path.dirname(log), { recursive: true });
  return fs.openSync(log, "a");
}

function startDetached({ argv, cwd, env, log, pidfile }) {
  const out = openLog(log);
  const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ["ignore", out, out] });
  child.on("error", (error) => {
    console.error(`não foi possível arrancar ${argv.join(" ")}: ${error.message}`);
    process.exit(1);
  });
  child.on("spawn", () => {
    child.unref();
    fs.writeFileSync(pidfile, `${child.pid}\n`);
    process.stdout.write(`${child.pid}\n`);
    process.exit(0);
  });
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "listeners": {
    const { pids, inUse } = listeners(Number(args[0]));
    process.stdout.write(pids.join(" ") + "\n");
    // exit 2: the port is in use, but by a process of ANOTHER user.
    process.exit(inUse && pids.length === 0 ? 2 : 0);
    break;
  }
  case "info":
    process.stdout.write(JSON.stringify(info(args[0])) + "\n");
    break;
  case "belongs":
    process.exit(belongs(args[0], args.slice(1)) ? 0 : 1);
    break;
  case "alive":
    process.exit(procUid(args[0]) === MY_UID ? 0 : 1);
    break;
  case "snapshot": {
    const [pid, file] = args;
    const p = info(pid);
    // Next.js renames its process ("next-server (vX)"), so /proc/<pid>/cmdline
    // no longer holds a runnable command. Rebuild it from the real executable.
    let exe = null;
    try {
      exe = fs.readlinkSync(`/proc/${pid}/exe`);
    } catch {
      /* gone */
    }
    const argvUsable = p.argv.length > 0 && path.isAbsolute(p.argv[0]) && fs.existsSync(p.argv[0]);
    if (!argvUsable && exe) {
      const script = p.cwd && fs.existsSync(path.join(p.cwd, "server.js")) ? ["server.js"] : p.argv.slice(1);
      p.argv = [exe, ...script];
    }
    const environ = (readSafe(`/proc/${pid}/environ`) || Buffer.alloc(0)).toString().split("\0").filter(Boolean);
    const env = Object.fromEntries(environ.map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));
    fs.writeFileSync(file, JSON.stringify({ ...p, env }, null, 2), { mode: 0o600 });
    break;
  }
  case "relaunch": {
    const [file, log, pidfile] = args;
    const snap = JSON.parse(fs.readFileSync(file, "utf8"));
    startDetached({ argv: snap.argv, cwd: snap.cwd, env: snap.env, log, pidfile });
    break;
  }
  case "start": {
    const [pidfile, log, cwd, sep, ...argv] = args;
    if (sep !== "--" || argv.length === 0) {
      console.error("uso: start <pidfile> <log> <cwd> -- <cmd> [args...]");
      process.exit(64);
    }
    startDetached({ argv, cwd, env: process.env, log, pidfile });
    break;
  }
  default:
    console.error(`comando desconhecido: ${cmd ?? "(nenhum)"}`);
    process.exit(64);
}
