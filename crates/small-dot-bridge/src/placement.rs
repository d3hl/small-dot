use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorBounds {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DotPlacement {
    pub monitor_id: String,
    pub normalized_x: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnappedPosition {
    pub x: i32,
    pub y: i32,
    pub placement: DotPlacement,
}

fn monitor_right(monitor: &MonitorBounds) -> i64 {
    monitor.x as i64 + monitor.width as i64
}

fn monitor_bottom(monitor: &MonitorBounds) -> i64 {
    monitor.y as i64 + monitor.height as i64
}

fn select_target_monitor(
    target_center_x: i32,
    target_y: i32,
    monitors: &[MonitorBounds],
) -> Option<&MonitorBounds> {
    if monitors.is_empty() {
        return None;
    }

    let cx = target_center_x as i64;
    let cy = target_y as i64;

    // Prefer monitors whose horizontal span contains the drag center.
    let horizontal_matches: Vec<&MonitorBounds> = monitors
        .iter()
        .filter(|m| cx >= m.x as i64 && cx < monitor_right(m))
        .collect();

    if !horizontal_matches.is_empty() {
        // If vertically stacked monitors overlap in X, prefer the one containing target_y,
        // otherwise the one whose top edge is closest to target_y.
        if let Some(exact) = horizontal_matches
            .iter()
            .copied()
            .find(|m| cy >= m.y as i64 && cy < monitor_bottom(m))
        {
            return Some(exact);
        }

        return horizontal_matches
            .into_iter()
            .min_by_key(|m| (cy - m.y as i64).abs());
    }

    // Outside all monitor horizontal spans: choose the monitor with nearest top-edge segment.
    monitors.iter().min_by_key(|m| {
        let clamped_x = cx.clamp(m.x as i64, (monitor_right(m) - 1).max(m.x as i64));
        let dx = cx - clamped_x;
        let dy = cy - m.y as i64;
        dx * dx + dy * dy
    })
}

/// Snaps a dragged Dot window center `(target_center_x, target_y)` flush to the top bezel
/// of the active or secondary monitor, clamping cleanly within that monitor's horizontal bounds.
pub fn snap_to_top_edge(
    target_center_x: i32,
    target_y: i32,
    window_width: u32,
    monitors: &[MonitorBounds],
) -> Option<SnappedPosition> {
    let monitor = select_target_monitor(target_center_x, target_y, monitors)?;

    let travel = (monitor.width as i64 - window_width as i64).max(0);
    let min_x = monitor.x as i64;
    let max_x = monitor.x as i64 + travel;

    let desired_left = (target_center_x as f64 - window_width as f64 / 2.0).round() as i64;
    let clamped_x = desired_left.clamp(min_x, max_x);

    let normalized_x = if travel > 0 {
        ((clamped_x - min_x) as f64 / travel as f64).clamp(0.0, 1.0)
    } else {
        0.5
    };

    Some(SnappedPosition {
        x: clamped_x as i32,
        y: monitor.y,
        placement: DotPlacement {
            monitor_id: monitor.id.clone(),
            normalized_x,
        },
    })
}

/// Restores a saved `DotPlacement` onto its matching monitor, or falls back gracefully
/// to top-center (`normalized_x = 0.5`) of the primary monitor if the saved monitor is absent.
pub fn restore_placement(
    saved: Option<&DotPlacement>,
    window_width: u32,
    monitors: &[MonitorBounds],
) -> Option<SnappedPosition> {
    if monitors.is_empty() {
        return None;
    }

    let (monitor, normalized_x) = match saved.and_then(|placement| {
        monitors
            .iter()
            .find(|m| m.id == placement.monitor_id)
            .map(|m| {
                let norm = if placement.normalized_x.is_finite() {
                    placement.normalized_x.clamp(0.0, 1.0)
                } else {
                    0.5
                };
                (m, norm)
            })
    }) {
        Some(matched) => matched,
        None => {
            let primary = monitors
                .iter()
                .find(|m| m.is_primary)
                .unwrap_or(&monitors[0]);
            (primary, 0.5)
        }
    };

    let travel = (monitor.width as i64 - window_width as i64).max(0) as f64;
    let x = monitor.x + (normalized_x * travel).round() as i32;

    Some(SnappedPosition {
        x,
        y: monitor.y,
        placement: DotPlacement {
            monitor_id: monitor.id.clone(),
            normalized_x,
        },
    })
}

#[derive(Debug, Clone)]
pub struct PlacementStore {
    path: PathBuf,
}

impl PlacementStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn load(&self) -> Option<DotPlacement> {
        let raw = fs::read_to_string(&self.path).ok()?;
        let placement: DotPlacement = serde_json::from_str(&raw).ok()?;
        if placement.monitor_id.trim().is_empty() || !placement.normalized_x.is_finite() {
            return None;
        }
        Some(DotPlacement {
            monitor_id: placement.monitor_id,
            normalized_x: placement.normalized_x.clamp(0.0, 1.0),
        })
    }

    pub fn save(&self, placement: &DotPlacement) -> std::io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let normalized = DotPlacement {
            monitor_id: placement.monitor_id.clone(),
            normalized_x: if placement.normalized_x.is_finite() {
                placement.normalized_x.clamp(0.0, 1.0)
            } else {
                0.5
            },
        };
        let serialized = serde_json::to_string_pretty(&normalized)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
        fs::write(&self.path, serialized)
    }
}
