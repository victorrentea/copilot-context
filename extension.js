'use strict';
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { currentSession, recentSessions, sessionStateDir } = require('./lib/locate');
const { render } = require('./lib/render');

function dbPaths(context) {
  // globalStorageUri = <User>/globalStorage/<extension id>; storageUri = <User>/workspaceStorage/<hash>/<extension id>
  const globalStorage = path.dirname(context.globalStorageUri.fsPath);
  return {
    globalStateDb: path.join(globalStorage, 'state.vscdb'),
    agentHostDb: path.join(globalStorage, 'agent-host.db'),
    workspaceStateDb: context.storageUri && path.join(path.dirname(context.storageUri.fsPath), 'state.vscdb'),
  };
}

async function open(context, sessionId, title) {
  const events = path.join(sessionStateDir(sessionId), 'events.jsonl');
  const outDir = path.join(context.globalStorageUri.fsPath, 'contexts');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${sessionId}.md`);
  fs.writeFileSync(out, render(events, { title, sessionId }));
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(out));
}

async function pick(context) {
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const sessions = recentSessions({ cwd: folder && folder.uri.fsPath });
  if (!sessions.length) {
    vscode.window.showInformationMessage('No Copilot session logs found in ~/.copilot/session-state.');
    return;
  }
  const choice = await vscode.window.showQuickPick(
    sessions.map((s) => ({
      label: (s.firstMessage || '(no message)').replace(/\s+/g, ' ').slice(0, 80),
      description: new Date(s.mtime).toLocaleString(),
      detail: s.sessionId,
      s,
    })),
    { placeHolder: 'Copilot session whose loaded context to show', matchOnDetail: true },
  );
  if (choice) await open(context, choice.s.sessionId);
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('copilotContext.show', async () => {
      const found = currentSession(dbPaths(context));
      if (found) await open(context, found.sessionId, found.title);
      else await pick(context);
    }),
    vscode.commands.registerCommand('copilotContext.pick', () => pick(context)),
  );
}

module.exports = { activate, deactivate() {} };
