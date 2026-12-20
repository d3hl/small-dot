import { assert, mockHost, mountWorker, test } from 'orca/testing';
import * as main from './worker';

test('activates cleanly and updates the connection status bar item without refusals', async () => {
  const host = mockHost({
    settings: {
      bridgeUrl: 'ws://127.0.0.1:19420/ws',
      bearerToken: '',
    },
  });

  const worker = await mountWorker(main, { host });

  const statusUpdates = host.callsOf('statusBar.update');
  assert.deepEqual(statusUpdates, [
    {
      id: 'connection',
      text: 'Small Dot',
      icon: 'plug',
      tone: 'neutral',
      tooltip: 'Small Dot bridge ready',
    },
  ]);
  assert.deepEqual(worker.refusals, []);

  await worker.deactivate();
});
