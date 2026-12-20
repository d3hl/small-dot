import {
  DEFAULT_AUTO_COLLAPSE_MS,
  DEFAULT_HOTKEY_BINDINGS,
  DEFAULT_SUPPRESSION_STATE,
  isStickyAlertKind,
  sortAlertsByPriority,
  type Alert,
  type DotStatus,
  type HotkeyAction,
  type HotkeyBindings,
  type Reply,
  type SuppressionState,
} from "@small-dot/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { type ChimePlayer, createWebAudioChimePlayer } from "../audio/chime";
import type { DesktopBridge, PlacementContext } from "../bridge/tauriBridge";
import { restorePlacement } from "../placement/topEdgePlacement";
import { useDotDrag } from "../placement/useDotDrag";
import { Card } from "./Card";
import { Dot } from "./Dot";

export const COLLAPSED_OVERLAY_SIZE = { width: 120, height: 32 } as const;
export const EXPANDED_OVERLAY_SIZE = { width: 420, height: 380 } as const;

interface SmallDotShellProps {
  bridge: DesktopBridge;
  autoCollapseMs?: number;
  chimePlayer?: ChimePlayer;
}

function mergeAlerts(
  incoming: readonly Alert[],
  existing: readonly Alert[]
): Alert[] {
  const byId = new Map<string, Alert>();
  for (const alert of incoming) {
    byId.set(alert.id, alert);
  }
  for (const alert of existing) {
    byId.set(alert.id, alert);
  }
  return sortAlertsByPriority(Array.from(byId.values()));
}

export function SmallDotShell({
  bridge,
  autoCollapseMs = DEFAULT_AUTO_COLLAPSE_MS,
  chimePlayer,
}: SmallDotShellProps) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [workingCount, setWorkingCount] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hotkeyBindings, setHotkeyBindings] = useState<HotkeyBindings>(
    DEFAULT_HOTKEY_BINDINGS
  );
  const [focusReplyRequest, setFocusReplyRequest] = useState(0);
  const [suppression, setSuppression] = useState<SuppressionState>(
    DEFAULT_SUPPRESSION_STATE
  );

  const defaultChimePlayer = useMemo(() => createWebAudioChimePlayer(), []);
  const activeChimePlayer = chimePlayer ?? defaultChimePlayer;
  const chimePlayerRef = useRef<ChimePlayer>(activeChimePlayer);
  chimePlayerRef.current = activeChimePlayer;

  const suppressionRef = useRef<SuppressionState>(DEFAULT_SUPPRESSION_STATE);
  const placementContextRef = useRef<PlacementContext | null>(null);
  const hotkeyActionHandlerRef = useRef<(action: HotkeyAction) => void>(
    () => {}
  );

  const {
    isDragging,
    handleDotPointerDown,
    handleDotPointerMove,
    finishDrag,
    consumeSuppressedClick,
  } = useDotDrag(bridge, placementContextRef);

  useEffect(() => {
    let mounted = true;
    let receivedLiveAlert = false;
    let receivedLiveStatus = false;
    let receivedLiveSuppression = false;

    const applySuppression = (next: SuppressionState) => {
      suppressionRef.current = next;
      setSuppression(next);
    };

    void bridge.getQueueState().then((initial) => {
      if (!mounted) {
        return;
      }
      if (!receivedLiveSuppression && initial.suppression) {
        applySuppression(initial.suppression);
      }
      if (initial.alerts.length > 0) {
        setAlerts((prev) => mergeAlerts(initial.alerts, prev));
        if (
          !receivedLiveAlert &&
          initial.expanded &&
          !suppressionRef.current.isSuppressed
        ) {
          setExpanded(true);
          setCurrentIndex(0);
        }
      }
      if (!receivedLiveStatus && initial.workingCount > 0) {
        setWorkingCount(initial.workingCount);
      }
    });

    void bridge.getSuppressionState().then((state) => {
      if (mounted && !receivedLiveSuppression) {
        applySuppression(state);
      }
    });

    void bridge.getWorkingStatus().then((status) => {
      if (mounted && !receivedLiveStatus && status.working) {
        setWorkingCount(Math.max(1, status.workingSourceIds.length));
      }
    });

    void bridge.getHotkeyBindings().then((bindings) => {
      if (mounted) {
        setHotkeyBindings(bindings);
      }
    });

    void bridge.getPlacementContext().then((ctx) => {
      if (!mounted) {
        return;
      }

      const restored = restorePlacement(
        ctx.placement,
        ctx.windowWidth,
        ctx.monitors
      );
      if (restored) {
        placementContextRef.current = {
          ...ctx,
          windowX: restored.x,
          windowY: restored.y,
          placement: restored.placement,
        };
        if (restored.x !== ctx.windowX || restored.y !== ctx.windowY) {
          void bridge.setWindowPosition(restored.x, restored.y);
        }
      } else {
        placementContextRef.current = ctx;
      }
    });

    const unsubCreated = bridge.onAlertCreated((incoming) => {
      receivedLiveAlert = true;
      setAlerts((prev) =>
        sortAlertsByPriority([
          incoming,
          ...prev.filter((a) => a.id !== incoming.id),
        ])
      );
      if (!suppressionRef.current.isSuppressed) {
        setExpanded(true);
        setCurrentIndex(0);
      }
    });

    const unsubDismissed = bridge.onAlertDismissed((alertId) => {
      receivedLiveAlert = true;
      setErrorMessage(null);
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

    const unsubExpanded = bridge.onCardExpanded(() => {
      setCurrentIndex(0);
      setExpanded(true);
    });

    const unsubCollapsed = bridge.onCardCollapsed(() => {
      setExpanded(false);
    });

    const unsubStatus = bridge.onDotStatusChanged((event) => {
      receivedLiveStatus = true;
      setWorkingCount(event.workingCount);
    });

    const unsubWorking = bridge.onWorkingStatusChanged((status) => {
      receivedLiveStatus = true;
      setWorkingCount(
        status.working ? Math.max(1, status.workingSourceIds.length) : 0
      );
    });

    const unsubHotkeyBindings = bridge.onHotkeyBindingsUpdated((bindings) => {
      setHotkeyBindings(bindings);
    });

    const unsubHotkeyTriggered = bridge.onHotkeyTriggered((action) => {
      hotkeyActionHandlerRef.current(action);
    });

    const unsubSuppression = bridge.onSuppressionChanged((next) => {
      receivedLiveSuppression = true;
      const wasSuppressed = suppressionRef.current.isSuppressed;
      applySuppression(next);
      if (next.isSuppressed && !wasSuppressed) {
        setExpanded(false);
      }
    });

    const unsubChime = bridge.onChimeRequested((kind) => {
      if (
        !suppressionRef.current.isSuppressed &&
        !suppressionRef.current.chimeMuted
      ) {
        chimePlayerRef.current.play(kind);
      }
    });

    return () => {
      mounted = false;
      unsubCreated();
      unsubDismissed();
      unsubExpanded();
      unsubCollapsed();
      unsubStatus();
      unsubWorking();
      unsubHotkeyBindings();
      unsubHotkeyTriggered();
      unsubSuppression();
      unsubChime();
    };
  }, [bridge]);

  const hasStickyAlert = alerts.some((alert) => isStickyAlertKind(alert.kind));

  useEffect(() => {
    if (!expanded || alerts.length === 0 || hasStickyAlert) {
      return;
    }

    const timer = setTimeout(() => {
      setExpanded(false);
      void bridge.collapseCard();
    }, autoCollapseMs);

    return () => {
      clearTimeout(timer);
    };
  }, [expanded, alerts, currentIndex, hasStickyAlert, autoCollapseMs, bridge]);

  const clampedIndex =
    alerts.length === 0 ? 0 : Math.min(currentIndex, alerts.length - 1);
  const activeAlert = expanded ? (alerts[clampedIndex] ?? null) : null;
  const isCardExpanded = Boolean(activeAlert);
  const activeChoiceCount = activeAlert?.choices?.slice(0, 4).length ?? 0;

  useEffect(() => {
    void bridge.syncActiveCardHotkeys(isCardExpanded, activeChoiceCount);
  }, [bridge, isCardExpanded, activeChoiceCount]);

  useEffect(() => {
    const size = isCardExpanded
      ? EXPANDED_OVERLAY_SIZE
      : COLLAPSED_OVERLAY_SIZE;
    void bridge.resizeOverlayWindow(size.width, size.height);
  }, [bridge, isCardExpanded]);

  const dotStatus: DotStatus =
    alerts.length > 0 ? "unread_alert" : workingCount > 0 ? "working" : "idle";

  useEffect(() => {
    setErrorMessage(null);
    setIsSubmitting(false);
  }, [activeAlert?.id]);

  const handleDismiss = (alertId: string) => {
    setErrorMessage(null);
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

  const handleReply = async (reply: Reply) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await bridge.submitReply(reply);
      if (!result.ok) {
        setErrorMessage(result.error ?? "Failed to deliver Reply");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to deliver Reply"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJumpToOrca = async (alertId: string) => {
    setErrorMessage(null);
    try {
      const result = await bridge.jumpToAlert(alertId);
      if (!result.ok) {
        setErrorMessage(result.error ?? "Failed to jump to Orca");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to jump to Orca"
      );
    }
  };

  const handleCardInteract = () => {
    void bridge.focusOverlayWindow();
  };

  const handleExpandFromDot = () => {
    if (alerts.length === 0) {
      return;
    }
    setCurrentIndex(0);
    setExpanded(true);
    void bridge.expandCard();
  };

  const handleToggleMute = () => {
    const nextMuted = !suppressionRef.current.chimeMuted;
    const optimistic: SuppressionState = {
      ...suppressionRef.current,
      chimeMuted: nextMuted,
    };
    suppressionRef.current = optimistic;
    setSuppression(optimistic);
    void bridge.setChimeMuted(nextMuted).then((confirmed) => {
      suppressionRef.current = confirmed;
      setSuppression(confirmed);
    });
  };

  hotkeyActionHandlerRef.current = (action: HotkeyAction) => {
    switch (action.type) {
      case "quick_choice": {
        if (!activeAlert || isSubmitting) {
          return;
        }
        const choice = activeAlert.choices?.slice(0, 4)[action.index];
        if (!choice) {
          return;
        }
        void handleReply({
          alertId: activeAlert.id,
          text: choice.value,
          choiceId: choice.id,
        });
        return;
      }
      case "dismiss": {
        if (!activeAlert) {
          return;
        }
        handleDismiss(activeAlert.id);
        return;
      }
      case "focus_reply": {
        if (alerts.length === 0) {
          return;
        }
        if (!expanded) {
          setCurrentIndex(0);
          setExpanded(true);
          void bridge.expandCard();
        }
        void bridge.focusOverlayWindow();
        setFocusReplyRequest((count) => count + 1);
        return;
      }
    }
  };

  const handleDotClick = () => {
    if (consumeSuppressedClick()) {
      return;
    }
    handleExpandFromDot();
  };

  return (
    <main className="flex w-full justify-center bg-transparent">
      {activeAlert ? (
        <Card
          alert={activeAlert}
          currentIndex={clampedIndex}
          totalCount={alerts.length}
          hotkeyBindings={hotkeyBindings}
          focusReplyRequest={focusReplyRequest}
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          onPrev={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
          onNext={() =>
            setCurrentIndex((idx) => Math.min(alerts.length - 1, idx + 1))
          }
          onDismiss={handleDismiss}
          onReply={(reply) => {
            void handleReply(reply);
          }}
          onJumpToOrca={(alertId) => {
            void handleJumpToOrca(alertId);
          }}
          onClearError={() => setErrorMessage(null)}
          onInteract={handleCardInteract}
        />
      ) : (
        <Dot
          status={dotStatus}
          unreadCount={alerts.length}
          isDragging={isDragging}
          dndEnabled={suppression.dndEnabled}
          fullscreenActive={suppression.fullscreenActive}
          chimeMuted={suppression.chimeMuted}
          onToggleMute={handleToggleMute}
          onClick={handleDotClick}
          onExpand={handleExpandFromDot}
          onPointerDown={handleDotPointerDown}
          onPointerMove={handleDotPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        />
      )}
    </main>
  );
}
