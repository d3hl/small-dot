pub mod hotkeys;
pub mod model;
pub mod placement;
pub mod server;
pub mod state;

pub use hotkeys::{
    normalize_accelerator, HotkeyAction, HotkeyBindings, HotkeyError, HotkeyManager,
    HotkeyRegistrar, HotkeyStore, DEFAULT_DISMISS_HOTKEY, DEFAULT_FOCUS_REPLY_HOTKEY,
    DEFAULT_QUICK_CHOICE_HOTKEYS,
};

pub use model::{
    AgentActivityPayload, Alert, AlertKind, DotStatus, QueueState, QuickChoice, Reply, Source,
    SourceKind, WebhookAlertPayload, WebhookSource, WorkingStatus, WsEnvelope,
};
pub use placement::{
    restore_placement, snap_to_top_edge, DotPlacement, MonitorBounds, PlacementStore,
    SnappedPosition,
};
pub use server::{start_bridge, BridgeConfig, BridgeHandle, DEFAULT_BIND_ADDR};
pub use state::{AlertStore, BridgeEvent, DEFAULT_AUTO_COLLAPSE_SECS};
