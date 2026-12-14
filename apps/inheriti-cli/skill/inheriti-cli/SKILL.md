---
name: inheriti-cli
description: Use the Inheriti® CLI to find, create, inspect, reveal, download, or use protected plans and to configure Business automations and install, link, or operate SafeKey Agent on a user-managed server.
---

# Inheriti® CLI

Skill installation is optional. Regular commands never prompt for installation. Use a widget setup code only while its session is active. Run `inheriti skill install` only when the user wants to opt in.

Turn the user's requested outcome into the smallest supported CLI workflow. Check `inheriti version` and `inheriti help` for the installed build; commands vary by Business deployment and feature flags. Read only the reference for the task at hand. The CLI handles sign-in, governance, custody, and progress; the agent supplies non-secret context and interprets safe status.

In user-facing text, use **Inheriti®**, **Inheriti® Business**, **Inheriti® CLI**, and **Inheriti® MCP** when naming those products. Preserve technical literals such as `inheriti`, package names, flags, paths, and URLs exactly.

When the user asks to run an API or another deployed workload that uses protected values, state the Inheriti® Business Automation recommendation for that runtime before presenting the asset mapping. Read the [automation example catalog and asset selection guide](references/automation-examples.md) before proposing a plan or configuring the workload. Also use the catalog for requests to build or configure an automation directly.

Before recommending assets for a workload, verify its input contract and show the source for each suggested asset. If the contract is unavailable, ask for the missing non-secret input names and their purpose. Leave asset types and the plan creation command pending until there is evidence for the mapping.

A prompt with `inheriti automations finish-setup --setup ID` is already approved in Business: run it as [described](references/automations.md#finish-an-approved-setup) without asking setup questions. Before creating or configuring an Automation, including a connection or grant, GitHub setup, or a guided prompt copied from Business, apply the [responsible member decision](references/automations.md#choose-the-responsible-member) first. For standalone Agent setup, enrollment, or release policy, use the [SafeKey Agent operator guide](references/safekey-agent.md).

1. Identify the selected Organisation and resolve a plan name through safe metadata (`plans list`, then `plans show`). Disambiguate matches before an access or change. Ask only for missing non-secret facts.
2. Identify **where** the result is needed: a person's clipboard or file, a local child process, a verified workload, or a persistent provider secret store. Choose the command from that destination, not from an application name. For example, Terraform may run locally or in a workload; inspect its actual execution path before choosing delivery.
3. Preview the exact plan, selected fields, executable, file, workload, mappings, or cloud destination before a consequential action. Let the CLI and user complete its own prompts and approvals. Verify with safe metadata or status; never request a secret value in chat or capture it from clipboard, command output, logs, or a file.

Use [identity and discovery](references/identity-and-discovery.md) for login, Organisation selection, plan lookup, versions, and diagnostics. For plan creation or metadata, read [plans and inspection](references/plans-create-and-inspect.md). For field access, files, and cancellation, read [reveal and files](references/reveal-and-files.md). To run a program with plan fields, read [process delivery](references/process-delivery.md). For connection and grant lifecycle, including a guided prompt copied from Business, read [automations](references/automations.md), then the relevant section of [provider workflows](references/automation-providers.md). Read [troubleshooting](references/troubleshooting.md) when a flow fails or pauses.

For automations, preserve any Organisation, plan, provider, destination, member, connection, and managing team already supplied. Follow the [managing team guidance](references/automations.md#choose-the-managing-team) when the Business prompt includes team context. Establish the intended cloud account/profile and region or project before discovering resources; use [provider workflows](references/automation-providers.md) to identify a specific target. A resource appearing in a list does not establish intent.

Do not place secret values, custody shares, proofs, private keys, or bearer tokens in prompts, CLI arguments, shell history, environment setup, provider settings, or agent-visible output. `secrets resolve` is a special trusted-pipe API, not a way for the agent to read a value. Outside GitHub Actions, avoid `--output inherit` unless the user explicitly accepts the child program's logs; GitHub Actions rejects it. A natural-language request does not replace a plan's approval or authorise an unrelated deployment.
