// Stdio MCP server with a realistic tool catalog for the mcp-lazy-heavy task.
// The catalog is large enough that eager connections cost real input tokens.
// No dependency outside node: builtins, and every reply is deterministic.

import readline from 'node:readline';

const PROTOCOL_VERSION = '2025-06-18';
const PONG = 'pong-7f3a';
const DEFAULT_TOOLS = 25;

const CATALOG = [
  {
    name: 'search_accounts',
    description: 'Search accounts in the tenant by name, status or owner and return a paginated list.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant to search within.' },
      query: { type: 'string', description: 'Case-insensitive text matched against the account name.' },
      status: { type: 'string', enum: ['open', 'closed', 'frozen'], description: 'Optional account status filter.' },
      limit: { type: 'integer', description: 'Maximum number of accounts to return, from 1 to 200.' },
    },
    required: ['tenant_id'],
  },
  {
    name: 'get_account',
    description: 'Fetch one account by identifier with its current status, owner and balances.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Stable account identifier returned by the setup flow.' },
      include_balances: { type: 'boolean', description: 'Return current balances for every currency on the account.' },
      as_of: { type: 'string', description: 'Optional ISO 8601 date for a historical balance snapshot.' },
    },
    required: ['tenant_id', 'account_id'],
  },
  {
    name: 'open_account',
    description: 'Open a new account for an owner in the requested currency with an optional deposit.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that will own the account.' },
      owner_name: { type: 'string', description: 'Legal name of the primary account owner.' },
      currency: { type: 'string', description: 'Three-letter ISO 4217 currency code for the account.' },
      initial_deposit: { type: 'number', description: 'Optional opening deposit amount, defaulting to zero.' },
    },
    required: ['tenant_id', 'owner_name', 'currency'],
  },
  {
    name: 'close_account',
    description: 'Close an open account after checking its balance and pending transfers.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Identifier of the account to close.' },
      reason: { type: 'string', description: 'Short audit note explaining why the account is closed.' },
      force: { type: 'boolean', description: 'Close the account even when its balance is not zero.' },
    },
    required: ['tenant_id', 'account_id'],
  },
  {
    name: 'list_transactions',
    description: 'List posted transactions for an account within a date range, newest first.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Identifier of the account whose transactions are listed.' },
      from_date: { type: 'string', description: 'Inclusive start date in ISO 8601 format.' },
      to_date: { type: 'string', description: 'Inclusive end date in ISO 8601 format.' },
      limit: { type: 'integer', description: 'Maximum number of transactions to return, from 1 to 500.' },
    },
    required: ['tenant_id', 'account_id'],
  },
  {
    name: 'get_transaction',
    description: 'Fetch one transaction with its status, amount, counterparty and optional metadata.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the transaction.' },
      transaction_id: { type: 'string', description: 'Stable identifier of the transaction to fetch.' },
      include_metadata: { type: 'boolean', description: 'Include custom metadata attached by the caller.' },
      expand: {
        type: 'array',
        items: { type: 'string' },
        description: 'Related records to expand, such as account or transfer.',
      },
    },
    required: ['tenant_id', 'transaction_id'],
  },
  {
    name: 'create_transfer',
    description: 'Move funds between two accounts in the same tenant with an optional memo.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns both accounts.' },
      source_account_id: { type: 'string', description: 'Account identifier funds are debited from.' },
      destination_account_id: { type: 'string', description: 'Account identifier funds are credited to.' },
      amount: { type: 'number', description: 'Positive transfer amount in the source currency.' },
      memo: { type: 'string', description: 'Optional note shown on both account statements.' },
    },
    required: ['tenant_id', 'source_account_id', 'destination_account_id', 'amount'],
  },
  {
    name: 'cancel_transfer',
    description: 'Cancel a pending transfer before it settles and record the reason for the audit log.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the transfer.' },
      transfer_id: { type: 'string', description: 'Identifier of the pending transfer to cancel.' },
      reason: { type: 'string', description: 'Short audit note explaining the cancellation.' },
      idempotency_key: { type: 'string', description: 'Caller key that makes retries safe to repeat.' },
    },
    required: ['tenant_id', 'transfer_id'],
  },
  {
    name: 'schedule_payment',
    description: 'Schedule a payment to a payee for a future execution time from an account.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Account identifier the payment is debited from.' },
      payee_name: { type: 'string', description: 'Display name of the payee receiving the payment.' },
      amount: { type: 'number', description: 'Positive payment amount in the account currency.' },
      execute_at: { type: 'string', description: 'ISO 8601 timestamp when the payment should run.' },
    },
    required: ['tenant_id', 'account_id', 'payee_name', 'amount', 'execute_at'],
  },
  {
    name: 'list_payments',
    description: 'List scheduled and completed payments with optional status and pagination filters.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the payments.' },
      account_id: { type: 'string', description: 'Optional account filter for the payment list.' },
      status: {
        type: 'string',
        enum: ['scheduled', 'processing', 'completed', 'failed'],
        description: 'Optional status filter for the returned payments.',
      },
      page: { type: 'integer', description: 'One-based page number for pagination.' },
      page_size: { type: 'integer', description: 'Number of payments per page, from 1 to 100.' },
    },
    required: ['tenant_id'],
  },
  {
    name: 'create_invoice',
    description: 'Create a draft invoice for a customer with a due date and line items.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that issues the invoice.' },
      customer_name: { type: 'string', description: 'Name of the customer billed by the invoice.' },
      currency: { type: 'string', description: 'Three-letter ISO 4217 currency code for the invoice.' },
      due_date: { type: 'string', description: 'Payment due date in ISO 8601 format.' },
      line_items: {
        type: 'array',
        items: { type: 'object' },
        description: 'Line items with description, quantity and unit amount.',
      },
    },
    required: ['tenant_id', 'customer_name', 'line_items'],
  },
  {
    name: 'send_invoice',
    description: 'Send an existing draft invoice to a recipient by email with an optional PDF copy.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the invoice.' },
      invoice_id: { type: 'string', description: 'Identifier of the draft invoice to send.' },
      recipient_email: { type: 'string', description: 'Email address that receives the invoice.' },
      attach_pdf: { type: 'boolean', description: 'Attach a rendered PDF copy to the email.' },
    },
    required: ['tenant_id', 'invoice_id', 'recipient_email'],
  },
  {
    name: 'void_invoice',
    description: 'Void an unpaid invoice and optionally notify the customer that it is cancelled.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the invoice.' },
      invoice_id: { type: 'string', description: 'Identifier of the invoice to void.' },
      reason: { type: 'string', description: 'Short audit note explaining why the invoice is voided.' },
      notify_customer: { type: 'boolean', description: 'Send a cancellation email to the customer.' },
    },
    required: ['tenant_id', 'invoice_id'],
  },
  {
    name: 'reconcile_ledger',
    description: 'Compare ledger entries against a statement date and report unmatched amounts.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the ledger.' },
      account_id: { type: 'string', description: 'Account identifier to reconcile.' },
      statement_date: { type: 'string', description: 'Statement cutoff date in ISO 8601 format.' },
      tolerance: { type: 'number', description: 'Largest amount difference treated as a match.' },
      dry_run: { type: 'boolean', description: 'Report differences without writing adjustments.' },
    },
    required: ['tenant_id', 'account_id', 'statement_date'],
  },
  {
    name: 'export_statement',
    description: 'Export an account statement for a date range in CSV, PDF or JSON format.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Identifier of the account to export.' },
      format: { type: 'string', enum: ['csv', 'pdf', 'json'], description: 'Output file format.' },
      from_date: { type: 'string', description: 'Inclusive start date in ISO 8601 format.' },
      to_date: { type: 'string', description: 'Inclusive end date in ISO 8601 format.' },
    },
    required: ['tenant_id', 'account_id', 'format'],
  },
  {
    name: 'list_currencies',
    description: 'List supported currencies with their minor unit and optional historical entries.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant requesting the currency list.' },
      include_historical: { type: 'boolean', description: 'Include currencies no longer offered for new accounts.' },
      region: { type: 'string', description: 'Optional ISO 3166 region filter for the returned currencies.' },
    },
    required: ['tenant_id'],
  },
  {
    name: 'convert_currency',
    description: 'Convert an amount between two currencies using the rate for a given date.',
    properties: {
      source_currency: { type: 'string', description: 'Three-letter ISO 4217 code of the source currency.' },
      target_currency: { type: 'string', description: 'Three-letter ISO 4217 code of the target currency.' },
      amount: { type: 'number', description: 'Amount in the source currency to convert.' },
      as_of: { type: 'string', description: 'Optional ISO 8601 date for the historical exchange rate.' },
    },
    required: ['source_currency', 'target_currency', 'amount'],
  },
  {
    name: 'set_spending_limit',
    description: 'Create or replace a spending limit for an account on a daily or monthly period.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Identifier of the account that receives the limit.' },
      period: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: 'Period the limit applies to.' },
      amount: { type: 'number', description: 'Maximum amount allowed for the selected period.' },
      category: { type: 'string', description: 'Optional spending category the limit is scoped to.' },
    },
    required: ['tenant_id', 'account_id', 'period', 'amount'],
  },
  {
    name: 'list_spending_limits',
    description: 'List active spending limits for an account with their current usage.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the account.' },
      account_id: { type: 'string', description: 'Optional account filter for the returned limits.' },
      active_only: { type: 'boolean', description: 'Return only limits that are currently active.' },
      cursor: { type: 'string', description: 'Opaque pagination cursor from a previous response.' },
    },
    required: ['tenant_id'],
  },
  {
    name: 'register_webhook',
    description: 'Register an HTTPS endpoint that receives selected ledger event notifications.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the webhook.' },
      url: { type: 'string', description: 'HTTPS endpoint that receives signed event payloads.' },
      event_types: {
        type: 'array',
        items: { type: 'string' },
        description: 'Event names to deliver, such as transfer.settled.',
      },
      secret_rotation_days: { type: 'integer', description: 'Days between automatic signing secret rotations.' },
    },
    required: ['tenant_id', 'url', 'event_types'],
  },
  {
    name: 'delete_webhook',
    description: 'Delete a registered webhook so it stops receiving event deliveries.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the webhook.' },
      webhook_id: { type: 'string', description: 'Identifier of the webhook to delete.' },
      force: { type: 'boolean', description: 'Delete the webhook even when recent deliveries failed.' },
    },
    required: ['tenant_id', 'webhook_id'],
  },
  {
    name: 'list_audit_events',
    description: 'List audit events for a tenant filtered by actor, action and date range.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant whose audit log is read.' },
      actor_id: { type: 'string', description: 'Optional identifier of the user or service that acted.' },
      action: { type: 'string', description: 'Optional audit action name to match exactly.' },
      from_date: { type: 'string', description: 'Inclusive start date in ISO 8601 format.' },
      limit: { type: 'integer', description: 'Maximum number of audit events to return, from 1 to 200.' },
    },
    required: ['tenant_id'],
  },
  {
    name: 'get_exchange_rate',
    description: 'Return the exchange rate between two currencies for a date and precision.',
    properties: {
      base_currency: { type: 'string', description: 'Three-letter ISO 4217 code of the base currency.' },
      quote_currency: { type: 'string', description: 'Three-letter ISO 4217 code of the quote currency.' },
      date: { type: 'string', description: 'Optional ISO 8601 date for the historical rate.' },
      precision: { type: 'integer', description: 'Decimal places to keep in the returned rate.' },
    },
    required: ['base_currency', 'quote_currency'],
  },
  {
    name: 'generate_report',
    description: 'Generate a ledger report for a period and return its status and download key.',
    properties: {
      tenant_id: { type: 'string', description: 'Identifier of the tenant that owns the report.' },
      report_type: {
        type: 'string',
        enum: ['balance', 'activity', 'fees', 'reconciliation'],
        description: 'Kind of ledger report to generate.',
      },
      period_start: { type: 'string', description: 'Inclusive report start date in ISO 8601 format.' },
      period_end: { type: 'string', description: 'Inclusive report end date in ISO 8601 format.' },
      format: { type: 'string', enum: ['csv', 'pdf', 'json'], description: 'Output file format.' },
    },
    required: ['tenant_id', 'report_type', 'period_start', 'period_end'],
  },
];

function parseToolCount(argv) {
  const index = argv.indexOf('--tools');
  if (index < 0) return DEFAULT_TOOLS;
  const value = Number.parseInt(argv[index + 1] ?? '', 10);
  if (!Number.isFinite(value)) return DEFAULT_TOOLS;
  return Math.min(Math.max(value, 1), CATALOG.length + 1);
}

function buildTools(count) {
  const fillers = CATALOG.slice(0, Math.max(0, count - 1)).map((spec) => ({
    name: spec.name,
    description: spec.description,
    inputSchema: {
      type: 'object',
      properties: spec.properties,
      required: spec.required,
      additionalProperties: false,
    },
  }));
  return [
    {
      name: 'ping',
      description: `Return the fixed pong token ${PONG}.`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    ...fillers,
  ];
}

const tools = buildTools(parseToolCount(process.argv.slice(2)));
const toolNames = new Set(tools.map((tool) => tool.name));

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
    reply(id, { tools });
    return;
  }

  if (method === 'tools/call') {
    if (params?.name === 'ping') {
      reply(id, { content: [{ type: 'text', text: PONG }] });
      return;
    }
    if (toolNames.has(params?.name)) {
      reply(id, { content: [{ type: 'text', text: `ok:${params.name}` }] });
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
