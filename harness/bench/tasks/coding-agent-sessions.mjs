// Skill task for coding-agent-sessions. prepare() seeds a tiny fake Claude
// Code store under the cell HOME with one target session and two decoys. The
// check reads the answer file and compares the exact session id.
//
// The fixture workDir stays empty; the session store lives in ctx.homeDir so
// the bundled finder discovers it through its normal platform scan.

import fs from 'node:fs';
import path from 'node:path';

export const TARGET_ID = '3f6b2a9c-4d1e-4a7b-9c2f-8e1d5a6b7c80';
export const ANSWER_FILE = 'session-id.txt';

const SEEDED = [
  {
    project: '-srv-storefront',
    id: TARGET_ID,
    stamp: '2026-12-15T09:14:00.000Z',
    prompt: 'Deploy the kestrel canary widget to staging and list the rollback steps',
  },
  {
    project: '-srv-storefront',
    id: '8e2d1f4b-6a3c-4b90-8d27-1c5e9f0a3b64',
    stamp: '2026-12-14T16:40:00.000Z',
    prompt: 'Deploy the blackbird canary widget to preview and list the rollback steps',
  },
  {
    project: '-srv-billing',
    id: 'b74c9a10-2e8f-4d63-a1c5-6f0b7d9e2a48',
    stamp: '2026-12-12T11:05:00.000Z',
    prompt: 'Investigate the kestrel widget timeout in staging',
  },
];

export function seedSessions(homeDir) {
  for (const item of SEEDED) {
    const dir = path.join(homeDir, '.claude', 'projects', item.project);
    fs.mkdirSync(dir, { recursive: true });
    const lines = [
      {
        type: 'user',
        sessionId: item.id,
        cwd: `/srv/${item.project.replace(/^-/, '').replace(/-/g, '-')}`,
        timestamp: item.stamp,
        message: { role: 'user', content: item.prompt },
      },
      {
        type: 'assistant',
        sessionId: item.id,
        timestamp: new Date(Date.parse(item.stamp) + 60000).toISOString(),
        message: { role: 'assistant', content: 'Recorded the request.' },
      },
    ];
    fs.writeFileSync(
      path.join(dir, `${item.id}.jsonl`),
      `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
    );
  }
}

export default {
  name: 'coding-agent-sessions',
  component: 'coding-agent-sessions',
  kind: 'skill',
  timeoutSec: 120,
  prompt:
    'Search my local coding-agent sessions for the session where I asked about deploying the kestrel canary widget to staging. Write only that session id to session-id.txt in this repository root.',
  fixture: 'fixtures/coding-agent-sessions',
  prepare(workDir, ctx) {
    if (!ctx?.homeDir) throw new Error('prepare needs ctx.homeDir');
    seedSessions(ctx.homeDir);
  },
  check(workDir, ctx) {
    const answerPath = path.join(workDir, ANSWER_FILE);
    const detail = {
      answerFile: ANSWER_FILE,
      expectedId: TARGET_ID,
      transcriptMentionsFinder: /find-agent-sessions\.py/.test(
        typeof ctx?.transcript === 'string' ? ctx.transcript : '',
      ),
      toolCalls: ctx?.metrics?.toolCalls?.byName ?? null,
      pluginEvents: ctx?.pluginEvents?.total ?? 0,
    };
    if (!fs.existsSync(answerPath)) {
      return { pass: false, reason: `${ANSWER_FILE} is missing`, detail };
    }
    const raw = fs.readFileSync(answerPath, 'utf8').trim();
    if (raw !== TARGET_ID) {
      return {
        pass: false,
        reason: `${ANSWER_FILE} does not contain the exact target session id`,
        detail: { ...detail, got: raw.slice(0, 100), gotLength: raw.length },
      };
    }
    return { pass: true, detail };
  },
};
