#!/usr/bin/env node
import { automationConfigurationComplete, withAutomationSecrets } from './automation-secrets.js';
import { CLI_VERSION } from './cli-version.js';
import { automationExitCode, messageFor } from './commands/errors.js';
import { requiredAutomationPlanId, secrets } from './commands/secrets.js';
import { BUILD_DEPLOYMENT, resolveConfiguration } from './configuration.js';
import { processTerminal } from './output.js';

const terminal = processTerminal();
const args = process.argv.slice(2);

async function run() {
  if (args.length === 1 && args[0] === '--version') {
    terminal.write(CLI_VERSION);
    return 0;
  }
  const separator = args.indexOf('--');
  if (!BUILD_DEPLOYMENT || args[0] !== 'secrets' || args[1] !== 'exec' || args[3] !== '--automation' ||
      separator < 6 || !args[separator + 1] || (separator - 4) % 2 !== 0 ||
      process.env.INHERITI_AUTOMATION_PROVIDER !== 'PORTABLE' || !automationConfigurationComplete(process.env))
    throw new Error('automation_configuration_required');
  for (let i = 4; i < separator; i += 2) {
    if (args[i] !== '--env') throw new Error('automation_configuration_required');
  }
  const config = resolveConfiguration(process.env);
  const argv = ['exec', requiredAutomationPlanId(args[2]), ...args.slice(4)];
  return withAutomationSecrets(config.apiUrl, process.env,
    context => secrets(context, terminal, argv, async id => requiredAutomationPlanId(id), true, process.env),
    undefined, config.deployment);
}

try {
  process.exitCode = await run();
} catch (error) {
  terminal.writeError(messageFor(error, true));
  process.exitCode = automationExitCode(error, true);
}
