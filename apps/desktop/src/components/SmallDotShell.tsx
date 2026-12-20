import {
  DEFAULT_AUTO_COLLAPSE_MS,
  isStickyAlertKind,
  sortAlertsByPriority,
  type Alert,
  type DotStatus,
} from '@small-dot/protocol';
import { useEffect, useState } from 'react';
import type { DesktopBridge } from '../bridge/tauriBridge';
import { Card } from './Card';
import { Dot } from './Dot';

interface SmallDotShellProps {
  bridge: DesktopBridge;
  autoCollapseMs?: number;
}

export function SmallDotShell({
  bridge,
  autoCollapseMs = DEFAULT_AUTO_COLLAPSE_MS,
}: SmallDotShellProps) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [workingCount, setWorkingCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    let receivedLiveAlert = false;
    let receivedLiveStatus = false;

    if (bridge.getQueueState) {
      void bridge.getQueueState().then((initial) => {
        if (!mounted) {
          return;
        }
        if (initial.alerts.length > 0) {
          setAlerts((prev) => {
            const byId = new Map<string, Alert>();
            for (const alert of initial.alerts) {
              byId.set(alert.id, alert);
            }
            for (const alert of prev) {
              byId.set(alert.id, alert);
            }
            return sortAlertsByPriority(Array.from(byId.values()));
          });
          if (!receivedLiveAlert && initial.expanded) {
            setExpanded(true);
            setCurrentIndex(0);
          }
        }
        if (!receivedLiveStatus && initial.workingCount > 0) {
          setWorkingCount(initial.workingCount);
        }
      });
    } else {
      void bridge.getActiveAlerts().then((initial) => {
        if (mounted && initial.length > 0) {
          setAlerts((prev) => {
            const byId = new Map<string, Alert>();
            for (const alert of initial) {
              byId.set(alert.id, alert);
            }
            for (const alert of prev) {
              byId.set(alert.id, alert);
            }
            return sortAlertsByPriority(Array.from(byId.values()));
          });
          if (!receivedLiveAlert) {
            setExpanded(true);
            setCurrentIndex(0);
          }
        }
      });
    }

    const unsubCreated = bridge.onAlertCreated((incoming) => {
      receivedLiveAlert = true;
      setAlerts((prev) =>
        sortAlertsByPriority([incoming, ...prev.filter((a) => a.id !== incoming.id)]),
      );
      setExpanded(true);
      setCurrentIndex(0);
    });

    const unsubDismissed = bridge.onAlertDismissed((alertId) => {
      receivedLiveAlert = true;
      setAlerts((prev) => {
        const next = prev.filter((a) => a.id !== alertId);
        if (next.length === 0) {
          setExpanded(false);
          setCurrentIndex(0);
        } else {
          setCurrentIndex((idx) => Math.min(idx, next.length - 1));
        }
        return next;
      });
    });

    const unsubExpanded = bridge.onCardExpanded?.(() => {
      setCurrentIndex(0);
      setExpanded(true);
    });

    const unsubCollapsed = bridge.onCardCollapsed?.(() => {
      setExpanded(false);
    });

    const unsubStatus = bridge.onDotStatusChanged?.((event) => {
      receivedLiveStatus = true;
      setWorkingCount(event.workingCount);
    });

    return () => {
      mounted = false;
      unsubCreated();
      unsubDismissed();
      unsubExpanded?.();
      unsubCollapsed?.();
      unsubStatus?.();
    };
  }, [bridge]);

  const hasStickyAlert = alerts.some((alert) => isStickyAlertKind(alert.kind));

  useEffect(() => {
    if (!expanded || alerts.length === 0 || hasStickyAlert) {
      return;
    }

    const timer = setTimeout(() => {
      setExpanded(false);
      void bridge.collapseCard?.();
    }, autoCollapseMs);

    return () => {
      clearTimeout(timer);
    };
  }, [expanded, alerts, currentIndex, hasStickyAlert, autoCollapseMs, bridge]);

  const clampedIndex = alerts.length === 0 ? 0 : Math.min(currentIndex, alerts.length - 1);
  const activeAlert = expanded ? (alerts[clampedIndex] ?? null) : null;

  const dotStatus: DotStatus =
    alerts.length > 0 ? 'unread_alert' : workingCount > 0 ? 'working' : 'idle';

  const handleDismiss = (alertId: string) => {
    setAlerts((prev) => {
      const next = prev.filter((a) => a.id !== alertId);
      if (next.length === 0) {
        setExpanded(false);
        setCurrentIndex(0);
      } else {
        setCurrentIndex((idx) => Math.min(idx, next.length - 1));
      }
      return next;
    });
    void bridge.dismissAlert(alertId);
  };

  const handleExpandFromDot = () => {
    if (alerts.length === 0) {
      return;
    }
    setCurrentIndex(0);
    setExpanded(true);
    void bridge.expandCard?.();
  };

  return (
    <main className="flex w-full justify-center bg-transparent">
      {activeAlert ? (
        <Card
          alert={activeAlert}
          currentIndex={clampedIndex}
          totalCount={alerts.length}
          onPrev={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
          onNext={() => setCurrentIndex((idx) => Math.min(alerts.length - 1, idx + 1))}
          onDismiss={handleDismiss}
        />
      ) : (
        <Dot status={dotStatus} unreadCount={alerts.length} onExpand={handleExpandFromDot} />
      )}
    </main>
  );
}
