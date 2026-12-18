//! Pure-Rust XShape input silhouette geometry matching `src-tauri/src/linux_webview.rs`.

pub(crate) fn clamp_linux_logical_size(w: f64, h: f64) -> (f64, f64) {
    let cw = if w.is_finite() {
        w.clamp(60.0, 8192.0)
    } else {
        420.0
    };
    let ch = if h.is_finite() {
        h.clamp(60.0, 8192.0)
    } else {
        440.0
    };
    (cw, ch)
}

pub(crate) fn apply_floating_logical_size(
    window: &tauri::WebviewWindow,
    w: f64,
    h: f64,
) -> tauri::Result<()> {
    let (cw, ch) = clamp_linux_logical_size(w, h);
    window.set_logical_size(tauri::LogicalSize::new(cw, ch))
}

pub(crate) fn apply_floating_physical_size(
    window: &tauri::WebviewWindow,
    phys_w: u32,
    phys_h: u32,
) -> tauri::Result<()> {
    let sf = window.scale_factor().unwrap_or(1.0);
    let safe_sf = if sf.is_finite() && sf > 0.1 { sf } else { 1.0 };
    apply_floating_logical_size(
        window,
        f64::from(phys_w) / safe_sf,
        f64::from(phys_h) / safe_sf,
    )
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct LinuxInputRegionSpec {
    pub win_log_w: i32,
    pub win_log_h: i32,
    pub full_capture: bool,
    pub locked: bool,
    pub layout: &'static str,
    pub scale_millis: u16,
    pub peek_edge: &'static str,
    pub banner_open: bool,
    pub banner_height_log: u16,
    pub headroom_banner_open: bool,
    pub top_offset_log: i32,
    pub left_offset_log: i32,
    pub right_offset_log: i32,
    pub is_2d_stage: bool,
    pub skill_dock_active: bool,
    pub skill_dock_rect: Option<(i32, i32, i32, i32)>,
    pub night_lamp_rect: Option<(i32, i32, i32, i32)>,
    pub companion_gift_rect: Option<(i32, i32, i32, i32)>,
    pub ask_bubble_rect: Option<(i32, i32, i32, i32)>,
    pub picker_rects: Option<[(i32, i32, i32, i32); 3]>,
    pub visit_rects: Vec<(i32, i32, i32, i32)>,
    pub extra_rects: Vec<(i32, i32, i32, i32)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum LinuxInputRegionShape {
    FullWindow,
    Empty,
    Rects(Vec<(i32, i32, i32, i32)>),
}

pub(crate) fn norm_box_to_logical_rect(
    bounds: [f64; 4],
    win_log_w: i32,
    win_log_h: i32,
) -> (i32, i32, i32, i32) {
    let w_f = f64::from(win_log_w.max(1));
    let h_f = f64::from(win_log_h.max(1));
    let x0 = (bounds[0] * w_f).floor() as i32;
    let y0 = (bounds[1] * h_f).floor() as i32;
    let x1 = (bounds[2] * w_f).ceil() as i32;
    let y1 = (bounds[3] * h_f).ceil() as i32;
    let cx0 = x0.clamp(0, win_log_w);
    let cy0 = y0.clamp(0, win_log_h);
    let cx1 = x1.clamp(cx0, win_log_w);
    let cy1 = y1.clamp(cy0, win_log_h);
    (cx0, cy0, cx1 - cx0, cy1 - cy0)
}

fn push_clamped_norm_rect(
    rects: &mut Vec<(i32, i32, i32, i32)>,
    nx0: f64,
    ny0: f64,
    nx1: f64,
    ny1: f64,
    win_log_w: i32,
    win_log_h: i32,
) {
    let rect = norm_box_to_logical_rect([nx0, ny0, nx1, ny1], win_log_w, win_log_h);
    if rect.2 > 0 && rect.3 > 0 {
        rects.push(rect);
    }
}

fn push_clamped_logical_rect(
    rects: &mut Vec<(i32, i32, i32, i32)>,
    rect: (i32, i32, i32, i32),
    win_log_w: i32,
    win_log_h: i32,
) {
    let (x, y, w, h) = rect;
    if w > 0 && h > 0 {
        let cx0 = x.clamp(0, win_log_w);
        let cy0 = y.clamp(0, win_log_h);
        let cx1 = x.saturating_add(w).clamp(cx0, win_log_w);
        let cy1 = y.saturating_add(h).clamp(cy0, win_log_h);
        if cx1 > cx0 && cy1 > cy0 {
            rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn push_oval_scanline_bands(
    rects: &mut Vec<(i32, i32, i32, i32)>,
    cx: f64,
    cy: f64,
    rx: f64,
    ry: f64,
    x_off: f64,
    y_off: f64,
    x_scale: f64,
    y_scale: f64,
    win_log_w: i32,
    win_log_h: i32,
    bands: usize,
) {
    let n = bands.max(1);
    let step = 2.0 / (n as f64);
    for i in 0..n {
        let dy0 = -1.0 + (i as f64) * step;
        let dy1 = (dy0 + step).min(1.0);
        let min_abs_dy = if dy0 <= 0.0 && dy1 >= 0.0 {
            0.0
        } else {
            dy0.abs().min(dy1.abs())
        };
        let half_w = rx * (1.0 - min_abs_dy * min_abs_dy).max(0.0).sqrt();
        if half_w <= 0.001 {
            continue;
        }
        let nx0 = x_off + (cx - half_w) * x_scale;
        let nx1 = x_off + (cx + half_w) * x_scale;
        let ny0 = y_off + (cy + dy0 * ry) * y_scale;
        let ny1 = y_off + (cy + dy1 * ry) * y_scale;
        push_clamped_norm_rect(rects, nx0, ny0, nx1, ny1, win_log_w, win_log_h);
    }
}

pub(crate) fn build_linux_input_region_shape(
    spec: &LinuxInputRegionSpec,
) -> LinuxInputRegionShape {
    if spec.win_log_w < 1 || spec.win_log_h < 1 || spec.full_capture {
        return LinuxInputRegionShape::FullWindow;
    }
    if spec.locked {
        let mut locked_rects: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(2);
        let top_off = spec.top_offset_log.clamp(0, (spec.win_log_h - 1).max(0));
        let stage_h = (spec.win_log_h - top_off).max(1);
        if spec.banner_open {
            let stage_y0_frac = f64::from(top_off) / f64::from(spec.win_log_h);
            let stage_h_frac = f64::from(stage_h) / f64::from(spec.win_log_h);
            let limit = crate::banner_hit_ry_limit_with_height(
                f64::from(stage_h),
                f64::from(spec.banner_height_log.max(54)),
            );
            push_clamped_norm_rect(
                &mut locked_rects,
                0.0,
                stage_y0_frac,
                1.0,
                stage_y0_frac + limit * stage_h_frac,
                spec.win_log_w,
                spec.win_log_h,
            );
        }
        if spec.headroom_banner_open {
            let top_h = (crate::headroom_banner_hit_height_log(
                f64::from(top_off),
                f64::from(stage_h),
                spec.peek_edge,
            )
            .ceil() as i32)
                .clamp(1, spec.win_log_h);
            locked_rects.push((0, 0, spec.win_log_w, top_h));
        }
        if let Some(ask_rect) = spec.ask_bubble_rect {
            push_clamped_logical_rect(&mut locked_rects, ask_rect, spec.win_log_w, spec.win_log_h);
        }
        for &visit_rect in &spec.visit_rects {
            push_clamped_logical_rect(
                &mut locked_rects,
                visit_rect,
                spec.win_log_w,
                spec.win_log_h,
            );
        }
        return if locked_rects.is_empty() {
            LinuxInputRegionShape::Empty
        } else {
            LinuxInputRegionShape::Rects(locked_rects)
        };
    }

    let mut rects: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(18);
    let win_w = spec.win_log_w;
    let win_h = spec.win_log_h;
    let top_off = spec.top_offset_log.clamp(0, (win_h - 1).max(0));
    let left_off = spec.left_offset_log.clamp(0, (win_w - 1).max(0));
    let right_off = spec.right_offset_log.clamp(0, (win_w - 1 - left_off).max(0));
    let stage_w = (win_w - left_off - right_off).max(1);
    let stage_h = (win_h - top_off).max(1);
    let stage_x0_frac = f64::from(left_off) / f64::from(win_w);
    let stage_w_frac = f64::from(stage_w) / f64::from(win_w);
    let stage_y0_frac = f64::from(top_off) / f64::from(win_h);
    let stage_h_frac = f64::from(stage_h) / f64::from(win_h);

    if spec.peek_edge == "left" {
        push_oval_scanline_bands(
            &mut rects,
            0.16,
            0.50,
            0.28,
            0.34,
            stage_x0_frac,
            stage_y0_frac,
            stage_w_frac,
            stage_h_frac,
            win_w,
            win_h,
            10,
        );
    } else if spec.peek_edge == "right" {
        push_oval_scanline_bands(
            &mut rects,
            0.84,
            0.50,
            0.28,
            0.34,
            stage_x0_frac,
            stage_y0_frac,
            stage_w_frac,
            stage_h_frac,
            win_w,
            win_h,
            10,
        );
    } else {
        let (pet_x0, pet_y0, pet_w_frac, pet_h_frac) = if spec.is_2d_stage {
            let (bw, bh) = crate::base_dimensions(spec.layout);
            let cur_scale = (f64::from(spec.scale_millis) / 1000.0).clamp(0.20, 2.00);
            let pw = ((bw * cur_scale) / f64::from(win_w)).clamp(0.05, stage_w_frac);
            let ph = ((bh * cur_scale) / f64::from(win_h)).clamp(0.05, stage_h_frac);
            (stage_x0_frac + (stage_w_frac - pw), 1.0 - ph, pw, ph)
        } else {
            (stage_x0_frac, stage_y0_frac, stage_w_frac, stage_h_frac)
        };

        let (cat_cx, cat_rx, head_rx, tail_max_x, desk_min_x, desk_max_x, desk_max_y) =
            match spec.layout {
                "108" => (0.51, 0.21, 0.175, 0.85, 0.04, 0.96, 0.95),
                "98" => (0.495, 0.23, 0.195, 0.875, 0.05, 0.96, 0.94),
                _ => (0.48, 0.25, 0.215, 0.90, 0.06, 0.95, 0.94),
            };
        push_oval_scanline_bands(
            &mut rects,
            cat_cx,
            0.50,
            cat_rx,
            0.27,
            pet_x0,
            pet_y0,
            pet_w_frac,
            pet_h_frac,
            win_w,
            win_h,
            10,
        );
        push_oval_scanline_bands(
            &mut rects,
            cat_cx,
            0.28,
            head_rx,
            0.165,
            pet_x0,
            pet_y0,
            pet_w_frac,
            pet_h_frac,
            win_w,
            win_h,
            8,
        );
        push_clamped_norm_rect(
            &mut rects,
            pet_x0 + 0.64 * pet_w_frac,
            pet_y0 + 0.48 * pet_h_frac,
            pet_x0 + tail_max_x * pet_w_frac,
            pet_y0 + 0.72 * pet_h_frac,
            win_w,
            win_h,
        );
        push_clamped_norm_rect(
            &mut rects,
            pet_x0 + desk_min_x * pet_w_frac,
            pet_y0 + 0.65 * pet_h_frac,
            pet_x0 + desk_max_x * pet_w_frac,
            pet_y0 + desk_max_y * pet_h_frac,
            win_w,
            win_h,
        );
        if spec.skill_dock_active && spec.skill_dock_rect.is_none() {
            push_clamped_norm_rect(
                &mut rects,
                pet_x0 + 0.14 * pet_w_frac,
                pet_y0 + 0.87 * pet_h_frac,
                pet_x0 + 0.86 * pet_w_frac,
                pet_y0 + 1.0 * pet_h_frac,
                win_w,
                win_h,
            );
        }
        for extra in [spec.night_lamp_rect, spec.companion_gift_rect]
            .into_iter()
            .flatten()
        {
            push_clamped_logical_rect(&mut rects, extra, win_w, win_h);
        }
    }

    if spec.skill_dock_active {
        if let Some(dock_rect) = spec.skill_dock_rect {
            push_clamped_logical_rect(&mut rects, dock_rect, win_w, win_h);
        }
    }

    // AI Ask Confirmation Bubble (#272) — clickable in both normal AND unlocked edge-peek modes
    if let Some(ask_rect) = spec.ask_bubble_rect {
        push_clamped_logical_rect(&mut rects, ask_rect, win_w, win_h);
    }

    if spec.banner_open {
        let limit = crate::banner_hit_ry_limit_with_height(
            f64::from(stage_h),
            f64::from(spec.banner_height_log.max(54)),
        );
        push_clamped_norm_rect(
            &mut rects,
            0.0,
            stage_y0_frac,
            1.0,
            stage_y0_frac + limit * stage_h_frac,
            win_w,
            win_h,
        );
    }

    if spec.headroom_banner_open {
        let top_h = (crate::headroom_banner_hit_height_log(
            f64::from(top_off),
            f64::from(stage_h),
            spec.peek_edge,
        )
        .ceil() as i32)
            .clamp(1, win_h);
        rects.push((0, 0, win_w, top_h));
    }

    if let Some(picker_rects) = spec.picker_rects {
        for &picker_rect in &picker_rects {
            push_clamped_logical_rect(&mut rects, picker_rect, win_w, win_h);
        }
    }

    for &visit_rect in &spec.visit_rects {
        push_clamped_logical_rect(&mut rects, visit_rect, win_w, win_h);
    }

    for &extra_rect in &spec.extra_rects {
        push_clamped_logical_rect(&mut rects, extra_rect, win_w, win_h);
    }

    if rects.is_empty() {
        LinuxInputRegionShape::FullWindow
    } else {
        LinuxInputRegionShape::Rects(rects)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_spec(banner_open: bool, banner_height_log: u16, top_offset_log: i32) -> LinuxInputRegionSpec {
        LinuxInputRegionSpec {
            win_log_w: 420,
            win_log_h: 440 + top_offset_log,
            full_capture: false,
            locked: false,
            layout: "65",
            scale_millis: 1000,
            peek_edge: "none",
            banner_open,
            banner_height_log,
            headroom_banner_open: false,
            top_offset_log,
            left_offset_log: 0,
            right_offset_log: 0,
            is_2d_stage: false,
            skill_dock_active: false,
            skill_dock_rect: None,
            night_lamp_rect: None,
            companion_gift_rect: None,
            ask_bubble_rect: None,
            picker_rects: None,
            visit_rects: Vec::new(),
            extra_rects: Vec::new(),
        }
    }

    fn rects_contain(rects: &[(i32, i32, i32, i32)], x: i32, y: i32) -> bool {
        rects
            .iter()
            .any(|&(rx, ry, rw, rh)| x >= rx && x < rx + rw && y >= ry && y < ry + rh)
    }

    #[test]
    fn update_banner_input_region_expands_and_collapses_dynamically() {
        let LinuxInputRegionShape::Rects(collapsed) =
            build_linux_input_region_shape(&sample_spec(true, 54, 0))
        else {
            panic!("expected Rects for collapsed banner");
        };
        let LinuxInputRegionShape::Rects(expanded) =
            build_linux_input_region_shape(&sample_spec(true, 196, 0))
        else {
            panic!("expected Rects for expanded banner");
        };

        // Top collapsed bar is clickable in both states.
        assert!(rects_contain(&collapsed, 40, 24));
        assert!(rects_contain(&expanded, 40, 24));
        // Lower drawer / changelog link at y=165 (left edge outside cat head oval) is click-through
        // when collapsed, and clickable when expanded.
        assert!(!rects_contain(&collapsed, 40, 165));
        assert!(rects_contain(&expanded, 40, 165));
    }

    #[test]
    fn update_banner_input_region_respects_bubble_headroom_top_offset() {
        let LinuxInputRegionShape::Rects(rects) =
            build_linux_input_region_shape(&sample_spec(true, 180, 90))
        else {
            panic!("expected Rects with headroom offset");
        };
        // Upper bubble headroom stays click-through when headroom_banner_open is false.
        assert!(!rects_contain(&rects, 40, 30));
        // Expanded drawer starting at top_offset_log (90) covers y=90..270.
        assert!(rects_contain(&rects, 40, 110));
        assert!(rects_contain(&rects, 40, 250));
    }

    #[test]
    fn ask_bubble_and_visit_rects_stay_clickable_when_locked_and_edge_peeking() {
        let mut locked_spec = sample_spec(false, 54, 100);
        locked_spec.locked = true;
        locked_spec.ask_bubble_rect = Some((80, 14, 260, 140));
        locked_spec.visit_rects = vec![(12, 160, 180, 72)];
        locked_spec.extra_rects = vec![(360, 12, 50, 34)];

        let LinuxInputRegionShape::Rects(locked_rects) =
            build_linux_input_region_shape(&locked_spec)
        else {
            panic!("expected Rects when ask_bubble_rect and visit_rects are active under lock");
        };
        assert!(rects_contain(&locked_rects, 200, 120)); // ask bubble clickable under lock
        assert!(rects_contain(&locked_rects, 100, 190)); // visit knock card clickable under lock
        assert!(!rects_contain(&locked_rects, 380, 25)); // extra_rects stay click-through under lock
        assert!(!rects_contain(&locked_rects, 200, 340)); // cat body stays click-through under lock

        let mut peek_spec = sample_spec(false, 54, 100);
        peek_spec.peek_edge = "right";
        peek_spec.ask_bubble_rect = Some((80, 14, 260, 140));
        peek_spec.visit_rects = vec![(12, 160, 180, 72)];
        peek_spec.extra_rects = vec![(360, 12, 50, 34)];

        let LinuxInputRegionShape::Rects(peek_rects) = build_linux_input_region_shape(&peek_spec)
        else {
            panic!("expected Rects for unlocked edge-peek");
        };
        assert!(rects_contain(&peek_rects, 200, 120)); // ask bubble clickable in edge-peek
        assert!(rects_contain(&peek_rects, 100, 190)); // visit overlay clickable in edge-peek
        assert!(rects_contain(&peek_rects, 380, 25)); // extra overlay clickable in edge-peek
        assert!(rects_contain(&peek_rects, 360, 310)); // peeking cat clickable
        assert!(!rects_contain(&peek_rects, 40, 360)); // transparent left area click-through
    }

    #[test]
    fn extra_and_visit_rects_clamp_bounds_and_ignore_invalid_rects() {
        let mut spec = sample_spec(false, 54, 0);
        spec.visit_rects = vec![
            (8, 8, 44, 30),
            (-10, 410, 40, 50), // clamps to (0, 410, 30, 30)
            (120, 10, 0, 24),   // zero width -> ignored
        ];
        spec.extra_rects = vec![
            (360, 12, 52, 36),
            (120, 10, 24, -4),  // negative height -> ignored
            (500, 10, 30, 30),  // off-window -> ignored
        ];

        let LinuxInputRegionShape::Rects(rects) = build_linux_input_region_shape(&spec) else {
            panic!("expected Rects for unlocked normal window");
        };
        assert!(rects_contain(&rects, 20, 20));
        assert!(rects_contain(&rects, 10, 425));
        assert!(rects_contain(&rects, 385, 25));
        assert!(!rects_contain(&rects, 125, 18));
        assert!(!rects_contain(&rects, 260, 18));
        assert!(!rects_contain(&rects, 35, 425));

        // When locked with only extra_rects (no ask/visit/banners), region is Empty.
        let mut locked_extra_only = sample_spec(false, 54, 0);
        locked_extra_only.locked = true;
        locked_extra_only.extra_rects = vec![(8, 8, 44, 30)];
        assert_eq!(
            build_linux_input_region_shape(&locked_extra_only),
            LinuxInputRegionShape::Empty
        );
    }
}
