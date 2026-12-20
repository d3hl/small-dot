use small_dot_bridge::{
    restore_placement, snap_to_top_edge, DotPlacement, MonitorBounds, PlacementStore,
};

fn dual_monitors() -> Vec<MonitorBounds> {
    vec![
        MonitorBounds {
            id: "DISPLAY1".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        },
        MonitorBounds {
            id: "DISPLAY2".to_string(),
            x: 1920,
            y: -120,
            width: 2560,
            height: 1440,
            is_primary: false,
        },
    ]
}

#[test]
fn snap_to_top_edge_snaps_flush_and_clamps_within_primary_monitor() {
    let monitors = dual_monitors();
    let window_width = 420;

    // Mid-monitor drag even when cursor drifts downward (y = 85) stays flush at y = 0
    let mid = snap_to_top_edge(960, 85, window_width, &monitors).expect("snapped position");
    assert_eq!(mid.x, 750);
    assert_eq!(mid.y, 0);
    assert_eq!(mid.placement.monitor_id, "DISPLAY1");
    assert!((mid.placement.normalized_x - 0.5).abs() < 1e-6);

    // Dragging past left edge clamps cleanly to x = 0 (normalized_x = 0.0)
    let left_clamped =
        snap_to_top_edge(-50, 20, window_width, &monitors).expect("left clamped position");
    assert_eq!(left_clamped.x, 0);
    assert_eq!(left_clamped.y, 0);
    assert_eq!(left_clamped.placement.monitor_id, "DISPLAY1");
    assert!((left_clamped.placement.normalized_x - 0.0).abs() < 1e-6);

    // Dragging near right edge of primary monitor (still inside DISPLAY1) clamps to width - window_width
    let right_clamped =
        snap_to_top_edge(1910, 10, window_width, &monitors).expect("right clamped position");
    assert_eq!(right_clamped.x, 1500);
    assert_eq!(right_clamped.y, 0);
    assert_eq!(right_clamped.placement.monitor_id, "DISPLAY1");
    assert!((right_clamped.placement.normalized_x - 1.0).abs() < 1e-6);
}

#[test]
fn snap_to_top_edge_crosses_onto_secondary_monitor_and_snaps_to_its_top_bezel() {
    let monitors = dual_monitors();
    let window_width = 420;

    // Dragging across into DISPLAY2 (x: 1920..4480, y: -120) snaps flush to y = -120
    let crossed = snap_to_top_edge(2500, 40, window_width, &monitors).expect("secondary snap");
    assert_eq!(crossed.y, -120);
    assert_eq!(crossed.x, 2290); // 2500 - 210
    assert_eq!(crossed.placement.monitor_id, "DISPLAY2");

    // Dragging past far-right edge of DISPLAY2 clamps to 1920 + (2560 - 420) = 4060
    let far_right = snap_to_top_edge(5000, -100, window_width, &monitors).expect("far right");
    assert_eq!(far_right.x, 4060);
    assert_eq!(far_right.y, -120);
    assert_eq!(far_right.placement.monitor_id, "DISPLAY2");
    assert!((far_right.placement.normalized_x - 1.0).abs() < 1e-6);
}

#[test]
fn placement_store_persists_and_restores_or_falls_back_to_primary_top_center() {
    let monitors = dual_monitors();
    let window_width = 420;

    let temp_path = std::env::temp_dir().join(format!(
        "small-dot-placement-test-{}.json",
        uuid::Uuid::new_v4()
    ));
    let store = PlacementStore::new(temp_path.clone());

    // Nothing saved yet
    assert_eq!(store.load(), None);

    let saved_placement = DotPlacement {
        monitor_id: "DISPLAY2".to_string(),
        normalized_x: 0.25,
    };
    store.save(&saved_placement).expect("save placement");

    let loaded = store.load().expect("load saved placement");
    assert_eq!(loaded, saved_placement);

    // Restores onto DISPLAY2 at 25% of travel (2560 - 420 = 2140 -> 535 -> 1920 + 535 = 2455)
    let restored = restore_placement(Some(&loaded), window_width, &monitors).expect("restored");
    assert_eq!(restored.x, 2455);
    assert_eq!(restored.y, -120);
    assert_eq!(restored.placement.monitor_id, "DISPLAY2");
    assert!((restored.placement.normalized_x - 0.25).abs() < 1e-6);

    // If DISPLAY2 is disconnected, falls back gracefully to top-center of primary monitor
    let primary_only = vec![monitors[0].clone()];
    let fallback =
        restore_placement(Some(&loaded), window_width, &primary_only).expect("fallback");
    assert_eq!(fallback.x, 750);
    assert_eq!(fallback.y, 0);
    assert_eq!(fallback.placement.monitor_id, "DISPLAY1");
    assert!((fallback.placement.normalized_x - 0.5).abs() < 1e-6);

    let _ = std::fs::remove_file(&temp_path);
}
