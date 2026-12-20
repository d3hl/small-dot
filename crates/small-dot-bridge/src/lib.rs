pub mod model;
pub mod placement;
pub mod server;
pub mod state;

pub use model::{
    Alert, AlertKind, QuickChoice, Reply, Source, SourceKind, WebhookAlertPayload, WebhookSource,
    WorkingStatus, WsEnvelope,
};
pub use placement::{
    restore_placement, snap_to_top_edge, DotPlacement, MonitorBounds, PlacementStore,
    SnappedPosition,
};
pub use server::{start_bridge, BridgeConfig, BridgeHandle, DEFAULT_BIND_ADDR};
pub use state::{AlertStore, BridgeEvent};
