'use strict';
// events.jsonl of a Copilot session → one Markdown page of the text the model was sent.
const fs = require('fs');

const approxTokens = (chars) => Math.round(chars / 4);
const fmt = (n) => (n == null ? '' : Number(n).toLocaleString('en-US'));
const time = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { hour12: false }) : '');

function readEvents(eventsPath) {
  const out = [];
  for (const line of fs.readFileSync(eventsPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // a line still being written
    }
  }
  return out;
}

/** Top-level <tag>…</tag> blocks of a system prompt, runs of the same tag merged. */
function sections(text) {
  const re = /^<([a-z_]+)>\n[\s\S]*?^<\/\1>/gm;
  const out = [];
  let m;
  let covered = 0;
  while ((m = re.exec(text))) {
    covered += m[0].length;
    const last = out[out.length - 1];
    if (last && last.tag === m[1]) {
      last.count++;
      last.chars += m[0].length;
    } else out.push({ tag: m[1], count: 1, chars: m[0].length });
  }
  out.push({ tag: '(text outside tags)', count: 1, chars: text.length - covered });
  return out;
}

function fence(text) {
  const s = typeof text === 'string' ? text : JSON.stringify(text, null, 2);
  const longest = Math.max(2, ...(s.match(/`+/g) || ['']).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${s}\n${f}`;
}

/**
 * @param {string} eventsPath
 * @param {{title?: string, sessionId?: string}} meta
 */
function render(eventsPath, meta = {}) {
  const events = readEvents(eventsPath);
  const start = events.find((e) => e.type === 'session.start');
  const usages = events.filter((e) => e.type === 'session.usage_record').map((e) => ({ t: e.timestamp, ...e.data.usage }));
  const firstSystem = events.find((e) => e.type === 'system.message');
  const toolNames = {};
  const L = [];

  L.push(`# Loaded context${meta.title ? ` — ${meta.title}` : ''}`, '');
  const s = (start && start.data) || {};
  L.push(
    [
      meta.sessionId && `session \`${meta.sessionId}\``,
      s.selectedModel && `model **${s.selectedModel}**`,
      s.reasoningEffort && `effort ${s.reasoningEffort}`,
      s.contextTier && `tier ${s.contextTier}`,
      s.startTime && `started ${time(s.startTime)}`,
    ]
      .filter(Boolean)
      .join(' · '),
    '',
    `Source: [events.jsonl](${encodeURI('file://' + eventsPath)}) — what Copilot logged for this session. ` +
      'It holds every text sent to the model **except the JSON tool definitions**, which the log does not keep.',
    '',
  );

  if (usages.length) {
    L.push('## Model requests', '', '| # | time | model | input tokens | cache read | cache write | output |', '|--:|---|---|--:|--:|--:|--:|');
    usages.forEach((u, i) =>
      L.push(`| ${i + 1} | ${time(u.t)} | ${u.model || ''} | ${fmt(u.inputTokens)} | ${fmt(u.cacheReadTokens)} | ${fmt(u.cacheWriteTokens)} | ${fmt(u.outputTokens)} |`),
    );
    L.push('');
  }

  if (firstSystem) {
    const text = firstSystem.data.content || '';
    L.push(`## System prompt by section (${fmt(text.length)} chars ≈ ${fmt(approxTokens(text.length))} tokens)`, '', '| section | chars | ≈ tokens |', '|---|--:|--:|');
    for (const sec of sections(text))
      if (sec.chars > 0) L.push(`| ${sec.count > 1 ? `${sec.tag} × ${sec.count}` : sec.tag} | ${fmt(sec.chars)} | ${fmt(approxTokens(sec.chars))} |`);
    L.push('');
    const firstUsage = usages[0];
    if (firstUsage && firstUsage.inputTokens) {
      const before = events.slice(0, events.indexOf(events.find((e) => e.type === 'session.usage_record')));
      const chars = before
        .filter((e) => ['system.message', 'user.message', 'instruction.update'].includes(e.type))
        .reduce((n, e) => n + String(e.data.transformedContent || e.data.content || '').length, 0);
      const rest = firstUsage.inputTokens - approxTokens(chars);
      L.push(
        `> First request: **${fmt(firstUsage.inputTokens)}** input tokens. The text below accounts for ≈ ${fmt(approxTokens(chars))}; ` +
          `the other ≈ **${fmt(rest)}** are the tool definitions (JSON schemas), which only *Show Agent Debug Logs* shows.`,
        '',
      );
    }
  }

  L.push('## Timeline', '');
  let lastSystem;
  for (const e of events) {
    const d = e.data || {};
    switch (e.type) {
      case 'instruction.update':
        L.push(`### ⚙️ Runtime instruction — ${d.name || ''} (${d.authority || ''})`, '', d.content || '', '');
        break;
      case 'user.message':
        L.push(`### 👤 User · ${time(e.timestamp)}`, '', d.transformedContent || d.content || '', '');
        break;
      case 'system.message':
        if (d.content === lastSystem) L.push('### 🧠 System message — same as above', '');
        else L.push(`### 🧠 System message (${fmt((d.content || '').length)} chars)`, '', d.content || '', '');
        lastSystem = d.content;
        break;
      case 'assistant.message':
        L.push(`### 🤖 Assistant${d.model ? ` · ${d.model}` : ''}`, '');
        if (d.content) L.push(d.content, '');
        for (const t of d.toolRequests || []) {
          toolNames[t.toolCallId] = t.name;
          L.push(`**→ ${t.name}**`, '', fence(t.arguments), '');
        }
        break;
      case 'tool.execution_complete': {
        const r = d.result || {};
        L.push(`### 🔧 ${toolNames[d.toolCallId] || 'tool'} result${d.success === false ? ' (failed)' : ''}`, '', fence(r.content != null ? r.content : r), '');
        break;
      }
      case 'skill.invoked':
        L.push(`### 📚 Skill loaded — ${d.name}`, '', d.content || '', '');
        break;
      case 'system.notification':
        L.push('### 🔔 Notification', '', d.content || '', '');
        break;
      case 'session.compaction_complete':
        L.push(`### 🗜️ Compaction — ${fmt(d.preCompactionTokens)} → ${fmt(d.postCompactionTokens)} tokens`, '', d.summaryContent || '', '');
        break;
      default:
    }
  }
  return L.join('\n');
}

module.exports = { render, sections, readEvents };
