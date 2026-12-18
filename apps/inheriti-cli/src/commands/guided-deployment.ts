import type { ApprovedAutomationSetup } from '@safetech/inheriti-elements-core/node-base';
import { promptSelect, promptText } from '../render/select.js';

type Destination = ApprovedAutomationSetup['destination'];

export async function guidedDeployment(
  setup: Pick<ApprovedAutomationSetup, 'destination' | 'serviceName'>, interactive: boolean, signal: AbortSignal,
  user: string | undefined, command: readonly string[],
) {
  if (setup.destination === 'aws-ec2') {
    const name = setup.serviceName.replace(/\.service$/, '');
    if (!/^[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$/.test(name)) throw new Error('Choose a valid systemd service name in Inheriti® Business.');
    const account = user ?? (interactive ? (await promptText('Linux service account', 'Existing non-root username on the instance'))?.trim() : undefined);
    if (!account || account === 'root' || !/^[a-z_][a-z0-9_-]{0,31}$/.test(account))
      throw new Error('Provide an existing non-root Linux account with --run-as-user USER.');
    let args = command;
    if (!args.length && interactive) {
      const line = (await promptText('Application startup command', 'Example: /usr/bin/node /srv/app.js · No secrets or shell syntax'))?.trim();
      if (line && !/^[A-Za-z0-9_./:@=,+ -]+$/.test(line))
        throw new Error('For complex arguments use -- followed by the executable and its arguments.');
      args = line ? line.split(/ +/) : [];
    }
    if (!args[0]?.startsWith('/') || args.some(arg => !arg || /[\x00-\x1f\x7f]/.test(arg)))
      throw new Error('Use an absolute executable path, for example -- /usr/bin/node /srv/app.js.');
    const mode = interactive ? await promptSelect('How should the service be prepared?', [
      { value: 'preview', description: 'Preview the systemd files only' },
      { value: 'install', description: 'Review and confirm installation via AWS Systems Manager' },
    ], signal) : 'preview';
    if (!mode) return;
    return ['--service-name', name, '--run-as-user', account, ...(mode === 'install' ? ['--install'] : []), '--', ...args];
  }
  if (user || command.length) throw new Error('The service user and startup command are only for EC2.');
  if (!interactive || setup.destination === 'portable-runner' || setup.destination === 'github-actions') return [];
  const choice = await promptSelect('How should the container be prepared?', [
    { value: 'preview', description: 'Preview only. Deploy later through my pipeline' },
    { value: 'apply', description: 'Review and confirm an image with the Inheriti CLI installed' },
  ], signal);
  if (!choice) return;
  if (choice === 'preview') return [];
  const image = (await promptText('Published image URI', 'Use an image containing /usr/local/bin/inheriti. Never include credentials.'))?.trim();
  if (!image || !/^[a-zA-Z0-9][a-zA-Z0-9./_:-]*(?:@sha256:[a-f0-9]{64})?$/.test(image))
    throw new Error('Enter a published image URI without credentials.');
  return ['--apply', '--image', image];
}

export function nextDeploymentStep(destination: Destination, flags: readonly string[]) {
  switch (destination) {
    case 'portable-runner': return 'Start the app with ./inheriti-start.sh followed by its usual command.';
    case 'github-actions': return 'Run the approved workflow in GitHub Actions to use the protected values.';
    case 'aws-ec2': return flags.includes('--install') ? 'Start the reviewed systemd service when ready.' : 'Preview only. Install the files and start the service when ready.';
    default: return flags.includes('--apply') ? 'Check the new revision and run the workload.' : 'Preview only. Deploy through your pipeline or rerun setup with a published CLI-enabled image.';
  }
}
