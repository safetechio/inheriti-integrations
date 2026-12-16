#!/usr/bin/env node
import { CLI_VERSION } from './cli-version.js';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLI_COMMAND } from './install-identity.js';
import { BUILD_DEPLOYMENT, defaultConfigurationPath, resolveConfiguration } from './configuration.js';
import { defaultSessionPath } from './session-store.js';
import { createCliContext } from './session.js';
import { login } from './commands/login.js';
import { logout } from './commands/logout.js';
import { resolvePlanId } from './commands/plans.js';
import { listMemberLogs } from './commands/members.js';
export { parsePlanHints, parseMemberLogOptions } from './commands/arguments.js';
export { messageFor } from './commands/errors.js';
import { assertPlaintextDestination } from './commands/reveal.js';
import { completeWords, completionNeedsPlanContext, printCompletionScript } from './commands/completion.js';
import { processTerminal } from './output.js';
import { organizationCommand, selectedOrganization } from './organizations.js';
import { requireCliUpdate, updateCli } from './commands/update.js';
import type { Terminal } from './output.js';
import { enrollRunner } from './commands/runner-deployment.js';
import { setup } from './commands/setup.js';
import { registerCliCancel } from './cancellation.js';
import { runTerminalSetup } from './commands/terminal-runner.js';
import { automationFinishSetup } from './commands/automation-finish-setup.js';
import { automationManage, automationMetadata, automationRuntimeInstructions, automationRuntimeInstallEc2 } from './commands/automations.js';
import { automationRuntimeImage } from './commands/automation-runtime-image.js';
import { automationSetup } from './commands/automation-setup.js';
import { automationStatus } from './commands/automation-status.js';
import { automationExamples } from './commands/automation-examples.js';
import { githubAutomationCreate } from './commands/github-automation-setup.js';
import { pairAwsAutomationService } from './commands/automation-pair-aws.js';
import { pairEc2AutomationInstance } from './commands/automation-pair-ec2.js';
import { pairGoogleAutomationWorkload } from './commands/automation-pair-google.js';
import { publishAwsSecrets } from './commands/secrets-publish-aws.js';
import { publishGoogleSecrets } from './commands/secrets-publish-google.js';
import { automationConfigurationComplete, automationSecretsRequested, pairAutomationIdentity, withAutomationSecrets } from './automation-secrets.js';
import { usage, commandUsage, helpTopic } from './commands/help.js';
import { extractOrganization, parseResolveOptions, parseMemberLogOptions } from './commands/arguments.js';
import { secrets, requiredAutomationPlanId } from './commands/secrets.js';
import { plans } from './commands/plan-command.js';
import { automationExitCode, messageFor, providerDiagnosticFor, MESSAGES } from './commands/errors.js';
import { CLI_FEATURE_FLAGS } from './feature-flags.js';
import { openInheritiFile, PROTECTED_FILE_FLAGS } from '@safetech/inheriti-elements-core/node-base';
import { SafeKeyAgentCommand } from './commands/safekey-agent.js';
import { SafeKeyAgentEnrollmentCommand } from './commands/safekey-agent-enrollment.js';
import { SafeKeyAgentPlanAccessCommand } from './commands/safekey-agent-plan-access.js';
import { installSkill } from './commands/skill.js';

export async function run(
  argv: readonly string[],
  environmentVariables: Readonly<Record<string, string | undefined>>,
  terminal: Terminal,
): Promise<number> {
  const [command, ...rest] = argv;
  let automationSecretDelivery = false;
  if (command === undefined) { terminal.write(usage(environmentVariables)); return 1; }
  if (command === '--version' || command === 'version') {
    terminal.write(`${CLI_VERSION}\n`);
    return 0;
  }
  if (command === '--help') { terminal.write(usage(environmentVariables)); return 0; }
  const topic = helpTopic(argv);
  if (topic) {
    if ((topic[0] === 'plans' && topic[1] === 'create' && !Boolean(BUILD_DEPLOYMENT && CLI_FEATURE_FLAGS[BUILD_DEPLOYMENT].planCreation)) ||
        (topic[0] === 'plans' && topic[1] === 'open' && !Boolean(BUILD_DEPLOYMENT && PROTECTED_FILE_FLAGS[BUILD_DEPLOYMENT]))) {
      terminal.writeError('This feature is unavailable.'); return 1;
    }
    terminal.write(commandUsage(topic, environmentVariables)); return 0;
  }
  if (command === 'automation') {
    if (rest[0] !== 'setup' || !rest[1] || (rest[1].startsWith('-') && rest[1] !== '--enroll')) {
      terminal.writeError(commandUsage(['automation', 'setup'], environmentVariables));
      return 1;
    }
    return run(rest, environmentVariables, terminal);
  }
  if (command === 'setup' && rest[0] === '--enroll') {
    if (rest.length !== 1) { terminal.writeError(commandUsage(['automation', 'setup'], environmentVariables)); return 1; }
    try {
      return await enrollRunner(resolveConfiguration(environmentVariables, environmentVariables.INHERITI_ELEMENTS_CONFIRM_LIVE), terminal);
    } catch (error) {
      terminal.writeError(error instanceof Error && !('code' in error) && !(error instanceof SyntaxError)
        ? error.message : 'Check inheriti-runner.json, persistent key storage and the pairing window. Then retry enrollment.');
      return 1;
    }
  }
  if (command === 'setup' && rest[0] && !rest[0].startsWith('-')) {
    if (!terminal.interactive) {
      terminal.writeError('Open an interactive terminal to review the approved setup. For scripts use automations finish-setup.');
      return 1;
    }
    if (rest.includes('--terminal')) {
      const ticket = /^([a-f0-9]{4}-[a-f0-9]{8})(?:-([a-f0-9]{12}))?$/i.exec(rest[0]);
      if (!BUILD_DEPLOYMENT || rest.length !== 2 || rest[1] !== '--terminal' || !ticket) {
        terminal.writeError('Use the exact setup command shown in the widget.');
        return 1;
      }
      const controller = new AbortController();
      const unregister = registerCliCancel(controller);
      try {
        const config = resolveConfiguration(environmentVariables, environmentVariables.INHERITI_ELEMENTS_CONFIRM_LIVE);
        const context = createCliContext(config, defaultSessionPath(environmentVariables));
        return await runTerminalSetup(context, ticket[1]!, config, terminal, controller.signal, ticket[2]?.toLowerCase());
      } catch {
        if (!controller.signal.aborted) terminal.writeError('Terminal setup stopped. Check the widget and rerun the current command to resume.');
        return 1;
      } finally { unregister(); }
    }
    return run(['automations', 'finish-setup', '--setup', ...rest], environmentVariables, terminal);
  }
  // Printing a script needs no configuration, and must work before the CLI is ever configured.
  if (command === 'setup') return await setup(rest, environmentVariables, terminal);
  if (command === 'completion') return printCompletionScript(terminal, rest[0]);
  if (command === 'automations' && rest[0] === 'examples') {
    const version = CLI_VERSION;
    return await automationExamples(rest.slice(1), terminal, version);
  }
  if (command === '__complete' && (rest.length <= 1 || rest[0] === 'safekey-agent' ||
      (rest[0] === 'automations' && (rest.length === 2 || rest[1] === 'examples'))))
    return await completeWords(undefined, terminal, rest, environmentVariables);
  const managesAgentInBusiness = command === 'safekey-agent' && ['enroll', 'install', 'plan'].includes(rest[0] ?? '');
  if (command === 'safekey-agent' && !managesAgentInBusiness) return await SafeKeyAgentCommand.execute(rest, terminal,
    commandUsage(['safekey-agent', ...(['init', 'setup', 'link', 'status', 'policy'].includes(rest[0] ?? '') ? rest.slice(0, 1) : [])], environmentVariables),
    new URL('.', import.meta.url));
  if (command === 'skill') return rest[0] === 'install'
    ? installSkill(fileURLToPath(new URL('..', import.meta.url)), environmentVariables, terminal, rest.slice(1))
    : (terminal.writeError(commandUsage(['skill'], environmentVariables)), 1);
  if (command === 'plans' && rest[0] === 'open') {
    if (!BUILD_DEPLOYMENT || !PROTECTED_FILE_FLAGS[BUILD_DEPLOYMENT]) {
      terminal.writeError('Inheriti Workspace is unavailable.'); return 1;
    }
    if (rest.length !== 2 || !rest[1]) { terminal.writeError(commandUsage(['plans', 'open'], environmentVariables)); return 1; }
    try { await openInheritiFile(rest[1]); terminal.write('Opened in Inheriti Workspace.\n'); return 0; }
    catch { terminal.writeError('Could not open the file in Inheriti Workspace. Check the file and Workspace installation.'); return 1; }
  }
  const routing = { business: Boolean(BUILD_DEPLOYMENT) };
  try {
    if (command === 'login' && rest.length > 0) {
      terminal.writeError(commandUsage(['login'], environmentVariables));
      return 1;
    }
    if (command === 'logout' && rest.length > 0) {
      terminal.writeError(commandUsage(['logout'], environmentVariables));
      return 1;
    }
    const secretDelivery = command === 'secrets' && (rest[0] === 'exec' || rest[0] === 'resolve');
    const separator = rest.indexOf('--');
    const markerIndex = secretDelivery ? rest.slice(0, separator < 0 ? undefined : separator).indexOf('--automation') : -1;
    const automation = markerIndex >= 0;
    automationSecretDelivery = secretDelivery && automation;
    if (automation) rest.splice(markerIndex, 1);
    if (secretDelivery && (automation || automationSecretsRequested(environmentVariables))) {
      if (!automation || !automationConfigurationComplete(environmentVariables))
        throw new Error('automation_configuration_required');
    }
    if (command === 'secrets' && rest[0] === 'resolve') {
      const extracted = extractOrganization(rest);
      if ('error' in extracted) { terminal.writeError(extracted.error); return 1; }
      const args = extracted.argv.slice(1);
      const parsed = parseResolveOptions(args[0] && !args[0].startsWith('--') ? args.slice(1) : args);
      if ('error' in parsed) { terminal.writeError(parsed.error); return 1; }
      assertPlaintextDestination(terminal, parsed.allowPlaintextOutput);
    }
    const configuration = resolveConfiguration(environmentVariables, environmentVariables.INHERITI_ELEMENTS_CONFIRM_LIVE);
    routing.business = configuration.business === true;
    if (secretDelivery && automation) {
      if (!configuration.business) throw new Error('automation_business_required');
      const separator = rest.indexOf('--');
      if ((separator < 0 ? rest : rest.slice(0, separator)).includes('--organization'))
        throw new Error('automation_organization_option_forbidden');
      return await withAutomationSecrets(configuration.apiUrl, environmentVariables,
        (workload) => secrets(workload, terminal, rest, async (id) => requiredAutomationPlanId(id), true, environmentVariables),
        undefined, configuration.deployment);
    }
    const context = createCliContext(configuration, defaultSessionPath(environmentVariables));
    if (command === 'update') {
      if (rest.length > 1 || (rest.length === 1 && rest[0] !== '--install')) { terminal.writeError(commandUsage(['update'], environmentVariables)); return 1; }
      if (!configuration.business || !BUILD_DEPLOYMENT) { terminal.writeError('Updates require a channel-locked Inheriti® Business build.'); return 1; }
      return await updateCli(context, terminal, CLI_VERSION, rest[0] === '--install');
    }
    const widgetSetup = command === 'automations' && rest[0] === 'finish-setup' && rest[1] === '--setup'
      && /^[a-f0-9]{4}-[a-f0-9]{8}$/i.test(rest[2] ?? '')
      && (rest.length === 3 || (rest.length === 4 && rest[3] === '--prepare-deployment'));
    if (widgetSetup && configuration.business && terminal.interactive && !(await context.sessions.load())) {
      terminal.write('Sign in with the same SafeID as the widget. This saves a CLI session on this computer.');
      const status = await login(context, terminal);
      if (status !== 0) return status;
    }
    // shortcut: older installed clients cannot be blocked here, add server enforcement after OAuth clients are separated.
    if (configuration.business && BUILD_DEPLOYMENT &&
        (managesAgentInBusiness || ['organizations', 'plans', 'secrets', 'members', 'automations'].includes(command)) &&
        !(command === 'plans' && rest[0] === 'abort') &&
        !(command === 'automations' && (rest[0] === 'runtime' || (rest[0] === 'pair' && rest[1] === 'redeem')))) {
      const status = await requireCliUpdate(context, terminal, CLI_VERSION);
      if (status !== 0) return 1;
    }
    if (managesAgentInBusiness) {
      if (!configuration.business) { terminal.writeError(MESSAGES.business_context_required!); return 1; }
      const parsed = extractOrganization(rest);
      if ('error' in parsed) { terminal.writeError(parsed.error); return 1; }
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal, parsed.organizationId);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      const agentContext = {
        apiUrl: configuration.apiUrl,
        environment: configuration.environment,
        organizationId: organization.id,
        organizationName: organization.name,
        getBearerToken: () => scoped.core.getAccessToken(),
      };
      const help = commandUsage(['safekey-agent', rest[0]!], environmentVariables);
      return rest[0] === 'plan'
        ? await SafeKeyAgentPlanAccessCommand.execute(parsed.argv.slice(1), terminal, agentContext, help)
        : await SafeKeyAgentEnrollmentCommand.execute(parsed.argv, terminal, help, agentContext);
    }
    if (command === 'organizations') {
      if (!configuration.business) { terminal.writeError(MESSAGES.business_context_required!); return 1; }
      return await organizationCommand(context, configuration, defaultConfigurationPath(environmentVariables), terminal, rest);
    }
    if (command === 'automations') {
      if (!['list', 'grants', 'create', 'verify', 'trust', 'disable', 'usage', 'runtime', 'grant', 'setup', 'publish', 'pair', 'status', 'finish-setup'].includes(rest[0] ?? '')) { terminal.writeError(commandUsage(['automations'], environmentVariables)); return 1; }
      if (!configuration.business) { terminal.writeError(MESSAGES.business_context_required!); return 1; }
      if (rest[0] === 'pair' && rest[1] === 'redeem' && rest.length === 2) {
        await pairAutomationIdentity(configuration.apiUrl, environmentVariables);
        terminal.write('Workload identity verified.');
        return 0;
      }
      if ((rest[0] === 'list' && rest.length !== 1) || (rest[0] === 'grants' && (rest.length !== 2 || !rest[1] || rest[1].startsWith('--')))) {
        terminal.writeError(commandUsage(['automations', rest[0]!], environmentVariables)); return 1;
      }
      if (rest[0] === 'runtime') {
        const cliVersion = CLI_VERSION;
        if (rest[1] === 'install-instructions')
          return await automationRuntimeInstructions(terminal, cliVersion, rest.slice(2));
        if (rest[1] === 'install' && rest[2] === 'ec2') {
          const controller = new AbortController();
          const unregister = registerCliCancel(controller);
          try { return await automationRuntimeInstallEc2(terminal, cliVersion, rest.slice(3), configuration, controller.signal); }
          finally { unregister(); }
        }
        if (rest[1] === 'image') {
          const controller = new AbortController();
          const unregister = registerCliCancel(controller);
          try { return await automationRuntimeImage(terminal, cliVersion, rest.slice(2), controller.signal); }
          finally { unregister(); }
        }
        terminal.writeError(commandUsage(['automations', 'runtime'], environmentVariables)); return 1;
      }
      const scopedAutomation = ['setup', 'create', 'grant', 'status', 'finish-setup'].includes(rest[0]!) ||
        (rest[0] === 'pair' && rest[1] === 'start')
        ? extractOrganization(rest) : undefined;
      if (scopedAutomation && 'error' in scopedAutomation) { terminal.writeError(scopedAutomation.error); return 1; }
      const code = rest[0] === 'finish-setup' && rest[1] === '--setup' ? rest[2] : undefined;
      const scope = scopedAutomation?.organizationId ?? (code && /^[a-f0-9]{4}-[a-f0-9]{8}$/i.test(code)
        ? { prefix: code.slice(0, 4).toLowerCase() } : undefined);
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal, scope);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      scoped.organization = organization;
      if (rest[0] === 'finish-setup') {
        const controller = new AbortController();
        const unregister = registerCliCancel(controller);
        try { return await automationFinishSetup(scoped, configuration, terminal, (scopedAutomation?.argv ?? rest).slice(1), controller.signal); }
        finally { unregister(); }
      }
      if (rest[0] === 'status') {
        const controller = new AbortController();
        const unregister = registerCliCancel(controller);
        try { return await automationStatus(scoped, configuration, terminal, (scopedAutomation?.argv ?? rest).slice(1), controller.signal); }
        finally { unregister(); }
      }
      if (rest[0] === 'list' || rest[0] === 'grants') {
        const argumentsAfterVerb = rest.slice(1);
        const all = argumentsAfterVerb.at(-1) === '--all';
        const values = all ? argumentsAfterVerb.slice(0, -1) : argumentsAfterVerb;
        if (rest[0] === 'list' ? values.length !== 0 : values.length !== 1 || !values[0] || values[0].startsWith('--')) {
          terminal.writeError(rest[0] === 'list' ? `Usage: ${CLI_COMMAND} automations list [--all]` : `Usage: ${CLI_COMMAND} automations grants PLAN_ID [--all]`);
          return 1;
        }
        return await automationMetadata(scoped, configuration, terminal, rest[0] === 'grants' ? values[0] : undefined, all);
      }
      if (rest[0] === 'setup') return await automationSetup(scoped, configuration, terminal, (scopedAutomation?.argv ?? rest).slice(1));
      if (rest[0] === 'create' && rest[1] === 'github') return await githubAutomationCreate(scoped, configuration, terminal, (scopedAutomation?.argv ?? rest).slice(2));
      if (rest[0] === 'pair' && rest[1] === 'aws') {
        const controller = new AbortController();
        const unregister = registerCliCancel(controller);
        try { return await pairAwsAutomationService(scoped, configuration, terminal, rest.slice(2), controller.signal); }
        finally { unregister(); }
      }
      if (rest[0] === 'pair' && rest[1] === 'ec2') {
        const controller = new AbortController();
        const unregister = registerCliCancel(controller);
        try { return await pairEc2AutomationInstance(scoped, configuration, terminal, rest.slice(2), controller.signal); }
        finally { unregister(); }
      }
      if (rest[0] === 'pair' && rest[1] === 'google') {
        const controller = new AbortController();
        const unregister = registerCliCancel(controller);
        try { return await pairGoogleAutomationWorkload(scoped, configuration, terminal, rest.slice(2), controller.signal); }
        finally { unregister(); }
      }
      const controller = new AbortController();
      const unregister = registerCliCancel(controller);
      try { return await automationManage(scoped, configuration, terminal, controller.signal, scopedAutomation?.argv ?? rest); }
      finally { unregister(); }
    }
    if (command === 'secrets' && rest[0] === 'publish') {
      if (rest[1] !== 'aws' && rest[1] !== 'google') { terminal.writeError(commandUsage(['secrets', 'publish'], environmentVariables)); return 1; }
      if (!configuration.business) { terminal.writeError(MESSAGES.business_context_required!); return 1; }
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      scoped.organization = organization;
      if (rest[1] === 'aws') return await publishAwsSecrets(scoped, terminal, rest.slice(2));
      return await publishGoogleSecrets(scoped, terminal, rest.slice(2));
    }
    if (command === '__complete') {
      if (!configuration.business) return await completeWords(context, terminal, rest, environmentVariables);
      if (rest.at(-2) === '--organization') return await completeWords(context, terminal, rest, environmentVariables);
      const parsed = extractOrganization(rest);
      if ('error' in parsed) return 0;
      if (!completionNeedsPlanContext(parsed.argv)) return await completeWords(context, terminal, parsed.argv, environmentVariables);
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal, parsed.organizationId);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      scoped.organization = organization;
      return await completeWords(scoped, terminal, parsed.argv, environmentVariables);
    }
    if (command === 'login') {
      const status = await login(context, terminal);
      if (status !== 0 || !configuration.business || !BUILD_DEPLOYMENT) return status;
      return await requireCliUpdate(context, terminal, CLI_VERSION) === 1 ? 1 : 0;
    }
    if (command === 'logout') return await logout(context, terminal);
    if (command === 'members') {
      if (!configuration.business) { terminal.writeError(MESSAGES.business_context_required!); return 1; }
      const parsed = extractOrganization(rest);
      if ('error' in parsed) { terminal.writeError(parsed.error); return 1; }
      const [subcommand, memberId, ...options] = parsed.argv;
      if (subcommand !== 'logs' || !memberId || memberId.startsWith('--')) { terminal.writeError(commandUsage(['members'], environmentVariables)); return 1; }
      const filters = parseMemberLogOptions(options);
      if ('error' in filters) { terminal.writeError(filters.error); return 1; }
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal, parsed.organizationId);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      scoped.organization = organization;
      return await listMemberLogs(scoped, terminal, memberId, filters);
    }
    if (command === 'plans' || command === 'secrets') {
      if (!configuration.business) return command === 'plans' ? await plans(context, terminal, rest) : await secrets(context, terminal, rest, (id) => resolvePlanId(context, terminal, id));
      const parsed = extractOrganization(rest);
      if ('error' in parsed) { terminal.writeError(parsed.error); return 1; }
      const organization = await selectedOrganization(context, configuration, defaultConfigurationPath(environmentVariables), terminal, parsed.organizationId);
      const scoped = createCliContext(configuration, defaultSessionPath(environmentVariables), organization.id);
      scoped.organization = organization;
      return command === 'plans' ? await plans(scoped, terminal, parsed.argv, configuration) : await secrets(scoped, terminal, parsed.argv, (id) => resolvePlanId(scoped, terminal, id));
    }
    terminal.writeError(`Unknown command: ${command}`);
    return 1;
  } catch (error) {
    if (command === '__complete') return 0;
    const automationCommand = command === 'secrets' && rest[0] === 'publish' ? 'publish'
      : command === 'automations'
      ? ['create', 'setup', 'pair', 'grant', 'runtime', 'list', 'grants', 'usage', 'verify', 'trust', 'disable'].includes(rest[0] ?? '')
        ? rest[0] : 'command' : undefined;
    const providerDiagnostic = automationCommand && providerDiagnosticFor(error);
    terminal.writeError(messageFor(error, routing.business, automationCommand) +
      (providerDiagnostic ? `\n${providerDiagnostic}` : ''));
    return automationSecretDelivery ? automationExitCode(error, environmentVariables.INHERITI_AUTOMATION_PROVIDER === 'PORTABLE') : 1;
  }
}

// npm links the global binary, so argv[1] is the symlink while `import.meta.url` is its target.
const isEntrypoint = process.argv[1] !== undefined
    && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isEntrypoint) {
  const terminal = processTerminal();
  const argv = process.argv.slice(2);
  const lifecycleInstall = argv[0] === '__skill-install' && process.env.npm_lifecycle_event === 'postinstall';
  if (argv[0] === '__skill-install') {
    if (!process.env.CI && !(lifecycleInstall && process.getuid?.() === 0)) {
      const status = await installSkill(fileURLToPath(new URL('..', import.meta.url)), process.env, terminal, [], true);
      if (status !== 0) terminal.writeError(`Run ${CLI_COMMAND} skill install to retry.`);
    }
  } else if (argv[0] && argv[0] !== '__skill-install' && argv[0] !== 'skill' &&
      !(argv[0] === 'automations' && argv[1] === 'examples') &&
      !['--help', 'help', '--version', 'version', 'completion', '__complete', 'setup', 'automation', 'safekey-agent'].includes(argv[0])) {
    await installSkill(fileURLToPath(new URL('..', import.meta.url)), process.env, terminal, [], true);
  }
  if (argv[0] !== '__skill-install') process.exitCode = await run(argv, process.env, terminal);
}
