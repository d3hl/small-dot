import type { Alert } from '@small-dot/protocol';
import { useEffect, useState } from 'react';
import type { DesktopBridge } from '../bridge/tauriBridge';
import { Card } from './Card';
import { Dot } from './Dot';

interface SmallDotShellProps {
  bridge: DesktopBridge;
}

export function SmallDotShell({ bridge }: SmallDotShellProps) {
  const [alerts, setAlerts] = useState<Alert[]>([]);

  useEffect(() => {
    let mounted = true;

    void bridge.getActiveAlerts().then((initial) => {
      if (mounted && initial.length > 0) {
        setAlerts(initial);
      }
    });

    const unsubCreated = bridge.onAlertCreated((incoming) => {
      setAlerts((prev) => [incoming, ...prev.filter((a) => a.id !== incoming.id)]);
    });

    const unsubDismissed = bridge.onAlertDismissed((alertId) => {
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    });

    return () => {
      mounted = false;
      unsubCreated();
      unsubDismissed();
    };
  }, [bridge]);

  const activeAlert = alerts[0] ?? null;

  const handleDismiss = (alertId: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    void bridge.dismissAlert(alertId);
  };

  return (
    <main className="flex w-full justify-center bg-transparent">
      {activeAlert ? (
        <Card alert={activeAlert} onDismiss={handleDismiss} />
      ) : (
        <Dot hasPendingAlert={false} />
      )}
    </main>
  );
}
