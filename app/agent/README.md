# The agent

A Strands agent on the AgentCore runtime. The [README at the repository root](../../README.md) says how to run it.

- `main.py`: the entrypoint. It holds the system prompt, builds one agent per session, and streams the model's output.
- `model/load.py`: the model. It is an OpenAI-compatible client pointed at Ollama on `localhost:11434`. The model is `inkling-2-mini:26b-a5b-iq4_NL`.
- `memory/session.py`: AgentCore Memory, used only when deployed. Locally a conversation lives in the running process and is gone when it stops.
- `parse.py`: reads and checks the request body.

## Request

`POST /invocations` takes a JSON object:

- `prompt` (string): one user message. Used when `messages` is absent.
- `messages` (array): a full conversation history, `[{"role": ..., "content": [...]}]`. It takes precedence over `prompt`. Trailing `toolUse` blocks are removed before the agent runs.
- `actorId` (string, optional): identifies the user for memory. Defaults to `"default"`.

The session id is not in the body. It comes from the `X-Amzn-Bedrock-AgentCore-Runtime-Session-Id` header; send the same one to continue a conversation.

The response is a server-sent event stream of the model's events.

## Environment variables

| Variable | When | What it is |
| --- | --- | --- |
| `AGENTCORE_CREDENTIAL_AGENTOPENAICOMPATIBLEAPIKEY` | Local | The model's API key, read from `agentcore/.env.local`. Ollama accepts any value. |
| `CREDENTIAL_AGENTOPENAICOMPATIBLEAPIKEY_NAME` | Deployed | The AgentCore Identity provider that holds the key. Set by the deployment. |
| `MEMORY_AGENTMEMORY_ID` | Deployed | The AgentCore Memory to use. Set by the deployment. |
| `LOCAL_DEV` | Local | `1` reads the key from the environment instead of AgentCore Identity. `agentcore dev` sets it. |
