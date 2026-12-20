// Minimal stdio MCP server for the mcp-lazy benchmark task. It speaks enough
// JSON-RPC for OpenCode v2 to connect, list one tool and answer a call.
// No dependency outside node: builtins.

import readline from 'node:readline';

const PROTOCOL_VERSION = '2025-06-18';
const PONG = 'pong-7f3a';

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = message;

  if (method === 'initialize') {
    reply(id, {
      protocolVersion: params?.protocolVersion ?? PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'probe', version: '1.0.0' },
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'initialized') {
    return;
  }

  if (method === 'ping') {
    reply(id, {});
    return;
  }

  if (method === 'tools/list') {
    reply(id, {
      tools: [
        {
          name: 'ping',
          description: `Return the fixed pong token ${PONG}.`,
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        },
      ],
    });
    return;
  }

  if (method === 'tools/call') {
    if (params?.name === 'ping') {
      reply(id, { content: [{ type: 'text', text: PONG }] });
      return;
    }
    fail(id, -32602, `unknown tool: ${params?.name ?? 'none'}`);
    return;
  }

  if (method === 'resources/list') {
    reply(id, { resources: [] });
    return;
  }

  if (method === 'prompts/list') {
    reply(id, { prompts: [] });
    return;
  }

  if (id !== undefined) fail(id, -32601, `method not found: ${method ?? 'none'}`);
});
