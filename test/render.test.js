'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { render, sections } = require('../lib/render');

const system = 'You are an assistant.\n\n<bash>\nrun things\n</bash>\n<skill>\na\n</skill>\n<skill>\nb\n</skill>\n';

function log(events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const file = path.join(dir, 'events.jsonl');
  fs.writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n{"type":"partial');
  return file;
}

test('sections merges runs of the same tag and counts the text outside tags', () => {
  const s = sections(system);
  assert.deepStrictEqual(
    s.map((x) => [x.tag, x.count]),
    [['bash', 1], ['skill', 2], ['(text outside tags)', 1]],
  );
  assert.strictEqual(s.reduce((n, x) => n + x.chars, 0), system.length);
});

test('render shows the transformed user message, system prompt once, tool calls and results', () => {
  const file = log([
    { type: 'session.start', data: { selectedModel: 'm1', reasoningEffort: 'high' } },
    { type: 'user.message', timestamp: '2026-12-03T08:00:00Z', data: { content: 'hi', transformedContent: '<current_datetime>x</current_datetime>\n\nhi' } },
    { type: 'system.message', data: { content: system } },
    { type: 'session.usage_record', data: { usage: { model: 'm1', inputTokens: 1000, outputTokens: 5 } } },
    { type: 'assistant.message', data: { content: 'let me look', toolRequests: [{ toolCallId: 't1', name: 'bash', arguments: { command: 'ls' } }] } },
    { type: 'tool.execution_complete', data: { toolCallId: 't1', success: true, result: { content: 'a.txt', detailedContent: 'ui only' } } },
    { type: 'system.message', data: { content: system } },
  ]);
  const md = render(file, { title: 'T', sessionId: 'abc' });
  assert.match(md, /^# Loaded context — T/);
  assert.match(md, /<current_datetime>x<\/current_datetime>\n\nhi/);
  assert.strictEqual(md.split('You are an assistant.').length - 1, 1, 'system prompt printed once');
  assert.match(md, /System message — same as above/);
  assert.match(md, /\*\*→ bash\*\*\n\n```\n\{\n {2}"command": "ls"\n\}\n```/);
  assert.match(md, /### 🔧 bash result\n\n```\na\.txt\n```/);
  assert.doesNotMatch(md, /ui only/);
  assert.match(md, /skill × 2/);
  assert.match(md, /\*\*1,000\*\* input tokens/);
});
