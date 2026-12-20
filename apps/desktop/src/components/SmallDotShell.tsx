import type { Alert, Reply, WorkingStatus } from '@small-dot/protocol';
import { useEffect, useState } from 'react';
import type { DesktopBridge } from '../bridge/tauriBridge';
import { Card } from './Card';
import { Dot } from './Dot';

interface SmallDotShellProps {
  bridge: DesktopBridge;
}

export function SmallDotShell({ bridge }: SmallDotShellProps) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [workingStatus, setWorkingStatus] = useState<WorkingStatus>({
    working: false,
    workingSourceIds: [],
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    void bridge.getActiveAlerts().then((initial) => {
      if (mounted && initial.length > 0) {
        setAlerts(initial);
      }
    });

    void bridge.getWorkingStatus().then((status) => {
      if (mounted) {
        setWorkingStatus(status);
      }
    });

    const unsubCreated = bridge.onAlertCreated((incoming) => {
      setAlerts((prev) => [incoming, ...prev.filter((a) => a.id !== incoming.id)]);
    });

    const unsubDismissed = bridge.onAlertDismissed((alertId) => {
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
      setErrorMessage(null);
    });

    const unsubWorking = bridge.onWorkingStatusChanged((status) => {
      setWorkingStatus(status);
    });

    return () => {
      mounted = false;
      unsubCreated();
      unsubDismissed();
      unsubWorking();
    };
  }, [bridge]);

  const activeAlert = alerts[0] ?? null;

  useEffect(() => {
    setErrorMessage(null);
    setIsSubmitting(false);
  }, [activeAlert?.id]);

  const handleDismiss = (alertId: string) => {
    setErrorMessage(null);
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    void bridge.dismissAlert(alertId);
  };

  const handleReply = async (reply: Reply) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await bridge.submitReply(reply);
      if (!result.ok) {
        setErrorMessage(result.error ?? 'Failed to deliver Reply');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to deliver Reply');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJumpToOrca = async (alertId: string) => {
    setErrorMessage(null);
    try {
      const result = await bridge.jumpToAlert(alertId);
      if (!result.ok) {
        setErrorMessage(result.error ?? 'Failed to jump to Orca');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to jump to Orca');
    }
  };

  return (
    <main className="flex w-full justify-center bg-transparent">
      {activeAlert ? (
        <Card
          alert={activeAlert}
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          onDismiss={handleDismiss}
          onReply={(reply) => {
            void handleReply(reply);
          }}
          onJumpToOrca={(alertId) => {
            void handleJumpToOrca(alertId);
          }}
          onClearError={() => setErrorMessage(null)}
        />
      ) : (
        <Dot hasPendingAlert={false} isWorking={workingStatus.working} />
      )}
    </main>
  );
}
