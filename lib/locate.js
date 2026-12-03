'use strict';
// Which Copilot session is open in the Chat view, and where its log is on disk.
//
// VS Code keeps the chat shown in the Chat view under the workspace-state key
// `memento/interactive-session-view-copilot` (e.g. agent-host-copilotcli:/d6ad27ad-…).
// That id is VS Code's; the Copilot agent host maps it to its own SDK session id
// (chats_v2.provider_data.sdkSessionId in globalStorage/agent-host.db), which names
// the folder ~/.copilot/session-state/<sdkSessionId>/ holding events.jsonl.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { query } = require('./sqlite');

const ID = /^[A-Za-z0-9-]+$/;

function copilotHome() {
  return process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
}

function sessionStateDir(id) {
  return path.join(copilotHome(), 'session-state', id);
}

function hasLog(id) {
  return !!id && ID.test(id) && fs.existsSync(path.join(sessionStateDir(id), 'events.jsonl'));
}

function readState(dbPath, key) {
  const rows = query(dbPath, 'select value from ItemTable where key = ?', [key]);
  if (!rows.length) return undefined;
  try {
    return JSON.parse(rows[0].value);
  } catch {
    return undefined;
  }
}

/** The chat resource the Chat view shows, as {scheme, id}, from the workspace state DB. */
function chatInView(workspaceStateDb) {
  const view = readState(workspaceStateDb, 'memento/interactive-session-view-copilot');
  const res = view && view.sessionResource;
  if (!res) return undefined;
  const id = String(res.path || '').replace(/^\//, '');
  if (!id || id.startsWith('untitled-')) return undefined;
  return { scheme: res.scheme, id, resource: res.external || `${res.scheme}:/${id}` };
}

/** Copilot SDK session id behind a VS Code agent-host chat id. */
function sdkSessionId(agentHostDb, chatId) {
  if (!ID.test(chatId)) return undefined;
  const rows = query(
    agentHostDb,
    'select provider_data from chats_v2 where owner_session_uri = ? or origin_session_uri = ?',
    [`copilotcli:/${chatId}`, `copilotcli:/${chatId}`],
  );
  for (const r of rows) {
    try {
      const id = JSON.parse(r.provider_data).sdkSessionId;
      if (hasLog(id)) return id;
    } catch {
      // try the next row
    }
  }
  return hasLog(chatId) ? chatId : undefined;
}

/** Chat titles VS Code shows, by chat resource. */
function chatTitles(stateDb) {
  const index = readState(stateDb, 'chat.ChatSessionStore.index');
  const entries = (index && (index.entries || index)) || {};
  const out = {};
  for (const [k, v] of Object.entries(entries)) if (v && v.title) out[k] = v.title;
  return out;
}

/**
 * The session open in the Chat view: {sessionId, title} or undefined.
 * @param {{workspaceStateDb?: string, globalStateDb?: string, agentHostDb?: string}} dbs
 */
function currentSession(dbs) {
  const chat = chatInView(dbs.workspaceStateDb);
  if (!chat) return undefined;
  const sessionId = sdkSessionId(dbs.agentHostDb, chat.id);
  if (!sessionId) return undefined;
  const title = chatTitles(dbs.workspaceStateDb)[chat.resource] || chatTitles(dbs.globalStateDb)[chat.resource];
  return { sessionId, title };
}

function firstUserMessage(eventsPath) {
  const fd = fs.openSync(eventsPath, 'r');
  try {
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    for (const line of buf.subarray(0, n).toString('utf8').split('\n')) {
      if (!line.includes('"user.message"')) continue;
      try {
        return JSON.parse(line).data.content;
      } catch {
        return undefined;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return undefined;
}

/** Recent sessions with a log, newest first, optionally only those started in `cwd`. */
function recentSessions({ cwd, limit = 40 } = {}) {
  const root = path.join(copilotHome(), 'session-state');
  let dirs = [];
  try {
    dirs = fs.readdirSync(root);
  } catch {
    return [];
  }
  const all = [];
  for (const id of dirs) {
    const events = path.join(root, id, 'events.jsonl');
    let st;
    try {
      st = fs.statSync(events);
    } catch {
      continue;
    }
    let sessionCwd;
    try {
      const m = /^cwd: (.*)$/m.exec(fs.readFileSync(path.join(root, id, 'workspace.yaml'), 'utf8'));
      sessionCwd = m && m[1].trim();
    } catch {
      // no workspace.yaml
    }
    all.push({ sessionId: id, mtime: st.mtimeMs, cwd: sessionCwd, events });
  }
  all.sort((a, b) => b.mtime - a.mtime);
  const mine = cwd ? all.filter((s) => s.cwd === cwd) : all;
  return (mine.length ? mine : all).slice(0, limit).map((s) => ({ ...s, firstMessage: firstUserMessage(s.events) }));
}

module.exports = { copilotHome, sessionStateDir, currentSession, chatInView, sdkSessionId, chatTitles, recentSessions };
