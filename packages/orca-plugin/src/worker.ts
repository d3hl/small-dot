import type { OrcaWorkerApi } from 'orca/worker';

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  await orca.host.call('statusBar.update', {
    id: 'connection',
    text: 'Small Dot',
    icon: 'plug',
    tone: 'neutral',
    tooltip: 'Small Dot bridge ready',
  });

  orca.events.on('agent.status.changed', () => {
    // Outbound WebSocket Alert streaming is implemented in D3S-273.
  });
}

export async function deactivate(): Promise<void> {
  // Clean up outbound WebSocket resources in D3S-273.
}
