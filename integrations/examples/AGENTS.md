# Automation examples

Keep each example in a directory named for its lowercase, hyphen-separated ID. Add a version 1 `manifest.json`, `README.md`, `AGENTS.md`, a shared `app/` and one `targets/<id>/` directory per supported runtime. The manifest declares the ID, title, description, execution model, custody recommendation, protected field names and target descriptions. It can include a minimum stable CLI version.

The CLI copies the README, AGENTS.md, and the contents of `app/` and the selected target into a new directory. Keep destination paths unique and avoid symlinks, Git metadata, credential files and generated dependencies. Each target's `TARGET.md` describes its deploy identity, pairing and startup. Keep shared application logic in `app/`.

Use existing Inheriti CLI commands for plan creation, pairing, grant activation and protected execution. Tell the agent to offer plan creation or reuse where appropriate, and include **Configure your SafeKey Agent** when an Agent is recommended. Keep every credential out of the repository and document how to verify the expected result with synthetic data. Label evidence accurately when only local fixtures have run.

Document the example's plan asset mapping in its README and point the generated agent instructions to it. Identify each protected value, its recommended catalog type, and its runtime binding. Keep public settings in normal configuration. An API starter that receives independent protected environment variables should use a separate `PLAIN-TEXT` asset for each variable. Recommend `API-KEY` for an actual API credential when that is the example's input.
