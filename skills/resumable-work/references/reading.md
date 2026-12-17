# Reading list: durable and resumable agents

Sources checked on 2026-12-16. Prefer the official docs for the current
behavior of a framework you use.

## Durable execution engines

- [Temporal: What is Durable Execution?](https://docs.temporal.io/encyclopedia/durable-execution)
  and [Event History](https://docs.temporal.io/encyclopedia/event-history).
  A dead worker is replaced; another worker replays the event history to
  rebuild workflow state. Replay requires deterministic workflow code.
- [Restate: Key Concepts](https://docs.restate.dev/foundations/key-concepts)
  and [Durable Steps](https://docs.restate.dev/develop/ts/durable-steps).
  Every invocation has an execution journal and idempotency keys. External
  effects must be wrapped in durable steps.
- [Azure Durable Functions: Checkpoints and replay](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-checkpointing-and-replay).
  Event sourcing rebuilds orchestrator state after a restart or recycle.
- [Inngest: Durable workflows](https://www.inngest.com/docs/durable-execution/durable-workflows)
  and [best practices](https://www.inngest.com/docs/durable-execution/best-practices).
  Completed step outputs are saved. On resume the handler runs from the top,
  completed steps return saved results, and code outside steps runs again.
- [AWS Step Functions: States](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-states.html).
  Durability lives at state boundaries; a failed state retries or is caught.

## Agent frameworks

- [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
  and [checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers).
  Checkpoints snapshot graph state at supersteps, keyed by `thread_id`.
- [LlamaIndex Workflows: Writing durable workflows](https://developers.llamaindex.ai/python/llamaagents/workflows/durable_workflows)
  and [checkpointing](https://developers.llamaindex.ai/python/examples/workflow/checkpointing_workflows/).
  Context serializes to a dict; completed steps do not rerun and a mid-flight
  step is rewound and runs again.
- [OpenAI Agents SDK: Sessions](https://openai.github.io/openai-agents-python/sessions/).
  A session keeps conversation history across turns. It is memory, not a
  durable execution log.
- [Claude Agent SDK: Work with sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
  and [file checkpointing](https://code.claude.com/docs/en/agent-sdk/file-checkpointing).
  Sessions persist the conversation, not the filesystem. File snapshots are a
  separate mechanism.
- [Google ADK: Resume agents](https://adk.dev/runtime/resume/).
  With resumability enabled, re-invoking the original invocation id replays
  completed tool results and re-runs the failed step.
- [Vercel Workflow DevKit: Event sourcing](https://useworkflow.dev/docs/how-it-works/event-sourcing)
  and [WorkflowAgent](https://ai-sdk.dev/docs/agents/workflow-agent).
  Step inputs, outputs, sleeps and errors go to a run event log. Model calls
  and tools marked as steps get retries and persistence.

## Patterns and cautions

- [Diagrid: Checkpoints Are Not Durable Execution](https://www.diagrid.io/blog/checkpoints-are-not-durable-execution-why-langgraph-crewai-google-adk-and-others-fall-short-for-production-agent-workflows).
  Framework checkpoints save state. They do not by themselves provide failure
  detection, restart, duplicate prevention or coordination.
- [Datadog: Design durable AI agents that survive retries and failures](https://www.datadoghq.com/blog/durable-ai-agents/).
  Assign each state to one owner, use stable operation ids and reconcile with
  the system that owns each side effect.
- [HumanLayer 12-Factor Agents: Factor 12, stateless reducer](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-12-stateless-reducer.md).
  Model the loop as reduce(state, event). State lives in an event log or an
  external store, not in hidden process memory.
- [Stripe: Idempotency](https://stripe.com/blog/idempotency).
  A stable key lets a retried request return the original outcome.
- [Sagas (Garcia-Molina and Salem, 1987)](https://dl.acm.org/doi/10.1145/38713.38742).
  Long transactions are a sequence of local steps with compensating actions.
  Partial failure is expected.
- [Martin Fowler: Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html).
  Store changes as events and rebuild state by replay.
- [Akka Persistence](https://doc.akka.io/libraries/akka-core/current/typed/persistence.html).
  Event sourcing plus optional snapshots for recovery.

## Context, notes and files

- [LangChain: Context Engineering for Agents](https://www.langchain.com/blog/context-engineering-for-agents).
  Write, select, compress and isolate context; files and state objects persist
  what the window cannot hold.
- [Anthropic: Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents).
  Treat context as finite working memory; use notes and external state.
- [MemGPT](https://arxiv.org/abs/2310.08560) and
  [Letta MemFS](https://docs.letta.com/concepts/memfs).
  File-based memory and versioned memory files inside the agent's tools.
- [Planning with Files](https://github.com/OthmanAdi/planning-with-files).
  Community progress-file pattern for coding agents. Useful example, not a
  vendor standard; test its protocol before relying on it.
- [Anthropic: Equipping agents for the real world with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)
  and [checklist pattern](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).
  Skills load instructions and checklists. They do not define a durable state
  protocol across crashes.
