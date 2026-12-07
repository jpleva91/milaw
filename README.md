# milaw

A Michigan home-buying guide. It is an AI agent that explains, in plain language, how buying a house, condominium or land-contract home works in Michigan: the purchase agreement, contingencies, title, closing, taxes, and the laws that commonly apply.

It gives general information. It is not legal advice, it is not a lawyer, and using it does not create an attorney-client relationship. It can be wrong or out of date. Have a licensed Michigan real estate attorney review anything you are about to sign.

## What is here

- `app/agent`: the agent, built with the [Strands Agents SDK](https://strandsagents.com) on the [Amazon Bedrock AgentCore](https://aws.amazon.com/bedrock/agentcore/) runtime. Its instructions are the system prompt in `main.py`.
- `app/ui`: a chat page for the agent, and the small Node server that serves it. This page is interim and will be replaced.
- `agentcore`: the AgentCore project configuration and the CDK app that deploys it.

## Run it locally

The agent talks to a model served by [Ollama](https://ollama.com) on your own machine, so your questions and its answers stay there. The chat page loads its font from Google Fonts, which is the one request it makes elsewhere. You need:

- Python 3.10 or later and [uv](https://docs.astral.sh/uv/)
- Node.js 24 or later
- The AgentCore CLI: `npm install -g @aws/agentcore`
- Ollama 0.40.21 or later, with the model pulled: `ollama pull inkling-2-mini:26b-a5b-iq4_NL`. The model is a 19 GB download and uses about 22 GB of GPU memory at Ollama's default 32k context, so it needs a 24 GB card. To use a smaller model, change `model_id` in `app/agent/model/load.py`.

Ollama needs no API key, but the agent expects one to be set. Put a placeholder in `agentcore/.env.local`, which git ignores:

```
AGENTCORE_CREDENTIAL_AGENTOPENAICOMPATIBLEAPIKEY=ollama
```

Start the agent from the repository root. The chat page looks for it on port 8081:

```bash
agentcore dev --port 8081
```

In a second terminal, build the chat page and serve it:

```bash
(cd app/ui/web && npm install && npm run build)
node app/ui/server.mjs
```

Open http://127.0.0.1:8090. `HOST`, `PORT` and `UPSTREAM` change where the page is served and where it finds the agent.

To use the agent without the page:

```bash
curl -N -X POST http://127.0.0.1:8081/invocations \
  -H 'content-type: application/json' \
  -H 'x-amzn-bedrock-agentcore-runtime-session-id: any-id-of-at-least-33-characters-here' \
  -d '{"prompt": "Who usually pays the transfer tax in Michigan?"}'
```

To use a different model, change `model_id` and `base_url` in `app/agent/model/load.py`. Any server that speaks the OpenAI API works.

## Tests

```bash
node --test app/ui/test/
(cd app/ui/web && npm run typecheck && npm test)
```

## Deploying

`agentcore deploy` deploys the project to AWS, but the agent as written will not work there: its model address is `localhost`. Point `app/agent/model/load.py` at a hosted model first, and store that model's API key with AgentCore Identity.

Deploying writes your AWS account ID into `agentcore/aws-targets.json`. Leave that change uncommitted if you would rather not publish the ID.

## Licence and credits

milaw is released under the [MIT licence](LICENSE).

The chat page is built on the [Spec-01 hardware kit](https://spec-01.vercel.app) by Shu Ding, also MIT-licensed. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists the files that come from it and carries its licence.
