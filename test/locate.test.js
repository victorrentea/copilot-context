'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
process.env.COPILOT_HOME = path.join(dir, 'copilot');
const { currentSession, recentSessions } = require('../lib/locate');

function db(file, sql) {
  execFileSync('sqlite3', [file, sql]);
  return file;
}

function session(id, cwd, message) {
  const d = path.join(process.env.COPILOT_HOME, 'session-state', id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'workspace.yaml'), `id: ${id}\ncwd: ${cwd}\n`);
  fs.writeFileSync(path.join(d, 'events.jsonl'), JSON.stringify({ type: 'user.message', data: { content: message } }) + '\n');
}

session('sdk-1111', '/w/a', 'buna');
session('sdk-2222', '/w/b', 'other');

const view = JSON.stringify({ sessionResource: { scheme: 'agent-host-copilotcli', path: '/chat-aaaa', external: 'agent-host-copilotcli:/chat-aaaa' } });
const index = JSON.stringify({ entries: { 'agent-host-copilotcli:/chat-aaaa': { title: 'buna greeting' } } });
const workspaceStateDb = db(
  path.join(dir, 'ws.vscdb'),
  `create table ItemTable(key text, value blob);
   insert into ItemTable values('memento/interactive-session-view-copilot', '${view}');
   insert into ItemTable values('chat.ChatSessionStore.index', '${index}');`,
);
const agentHostDb = db(
  path.join(dir, 'agent-host.db'),
  `create table chats_v2(owner_session_uri text, origin_session_uri text, provider_data text);
   insert into chats_v2 values('copilotcli:/chat-aaaa', null, '{"sdkSessionId":"sdk-1111"}');`,
);

test('the chat in the view maps to its Copilot SDK session, with its title', () => {
  assert.deepStrictEqual(currentSession({ workspaceStateDb, agentHostDb }), { sessionId: 'sdk-1111', title: 'buna greeting' });
});

test('an untitled chat in the view has no session', () => {
  const untitled = JSON.stringify({ sessionResource: { scheme: 'agent-host-copilotcli', path: '/untitled-x' } });
  const ws = db(path.join(dir, 'ws2.vscdb'), `create table ItemTable(key text, value blob); insert into ItemTable values('memento/interactive-session-view-copilot', '${untitled}');`);
  assert.strictEqual(currentSession({ workspaceStateDb: ws, agentHostDb }), undefined);
});

test('missing databases give no session instead of throwing', () => {
  assert.strictEqual(currentSession({ workspaceStateDb: path.join(dir, 'none.db'), agentHostDb }), undefined);
});

test('recent sessions prefer the ones started in the workspace folder', () => {
  const s = recentSessions({ cwd: '/w/a' });
  assert.deepStrictEqual(s.map((x) => [x.sessionId, x.firstMessage]), [['sdk-1111', 'buna']]);
});
