use serde::Deserialize;
use small_dot_bridge::{normalize_accelerator, snap_to_top_edge, MonitorBounds};

#[derive(Debug, Deserialize)]
struct ParityVectors {
    hotkeys: Vec<HotkeyVector>,
    placement: Vec<PlacementVector>,
}

#[derive(Debug, Deserialize)]
struct HotkeyVector {
    input: String,
    ok: bool,
    normalized: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlacementVector {
    name: String,
    target_center_x: i32,
    target_y: i32,
    window_width: u32,
    monitors: Vec<MonitorBounds>,
    expected_x: i32,
    expected_y: i32,
    expected_monitor_id: String,
}

fn load_vectors() -> ParityVectors {
    let raw = include_str!("../../../packages/protocol/fixtures/parity-vectors.json");
    serde_json::from_str(raw).expect("valid parity-vectors.json")
}

#[test]
fn hotkey_normalization_matches_shared_parity_vectors() {
    let vectors = load_vectors();
    for vec in vectors.hotkeys {
        let result = normalize_accelerator(&vec.input);
        assert_eq!(
            result.is_ok(),
            vec.ok,
            "hotkey parity mismatch for {:?}",
            vec.input
        );
        if let Some(expected) = vec.normalized {
            assert_eq!(
                result.unwrap(),
                expected,
                "normalized mismatch for {:?}",
                vec.input
            );
        }
    }
}

#[test]
fn top_edge_placement_matches_shared_parity_vectors() {
    let vectors = load_vectors();
    for vec in vectors.placement {
        let snapped = snap_to_top_edge(
            vec.target_center_x,
            vec.target_y,
            vec.window_width,
            &vec.monitors,
        )
        .unwrap_or_else(|| panic!("expected snapped placement for {}", vec.name));

        assert_eq!(snapped.x, vec.expected_x, "{}: x mismatch", vec.name);
        assert_eq!(snapped.y, vec.expected_y, "{}: y mismatch", vec.name);
        assert_eq!(
            snapped.placement.monitor_id, vec.expected_monitor_id,
            "{}: monitor_id mismatch",
            vec.name
        );
    }
}
