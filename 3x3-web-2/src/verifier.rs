use crate::ResultData;

const SOLVED_3X3: &[u8; 54] = b"UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
const SOLVED_2X2: &[u8; 24] = b"UUUURRRRFFFFDDDDLLLLBBBB";
const VALID_COLORS: &[u8; 6] = b"URFDLB";

const CORNERS_2X2: [[usize; 3]; 8] = [
    [3, 4, 9],
    [2, 8, 17],
    [0, 16, 21],
    [1, 20, 5],
    [13, 11, 6],
    [12, 19, 10],
    [14, 23, 18],
    [15, 7, 22],
];

#[inline]
fn cycle4(s: &mut [u8], a: usize, b: usize, c: usize, d: usize) {
    let tmp = s[d];
    s[d] = s[c];
    s[c] = s[b];
    s[b] = s[a];
    s[a] = tmp;
}

fn rotate_face_3x3_cw(s: &mut [u8; 54], face: usize) {
    let base = face * 9;
    cycle4(s, base, base + 2, base + 8, base + 6);
    cycle4(s, base + 1, base + 5, base + 7, base + 3);
    match face {
        0 => {
            // U
            cycle4(s, 18, 36, 45, 9);
            cycle4(s, 19, 37, 46, 10);
            cycle4(s, 20, 38, 47, 11);
        }
        1 => {
            // R
            cycle4(s, 2, 51, 29, 20);
            cycle4(s, 5, 48, 32, 23);
            cycle4(s, 8, 45, 35, 26);
        }
        2 => {
            // F
            cycle4(s, 6, 9, 29, 44);
            cycle4(s, 7, 12, 28, 41);
            cycle4(s, 8, 15, 27, 38);
        }
        3 => {
            // D
            cycle4(s, 24, 15, 51, 42);
            cycle4(s, 25, 16, 52, 43);
            cycle4(s, 26, 17, 53, 44);
        }
        4 => {
            // L
            cycle4(s, 0, 18, 27, 53);
            cycle4(s, 3, 21, 30, 50);
            cycle4(s, 6, 24, 33, 47);
        }
        5 => {
            // B
            cycle4(s, 2, 36, 33, 17);
            cycle4(s, 1, 39, 34, 14);
            cycle4(s, 0, 42, 35, 11);
        }
        _ => {}
    }
}

fn rotate_face_2x2_cw(s: &mut [u8; 24], face: usize) {
    let base = face * 4;
    cycle4(s, base, base + 1, base + 3, base + 2);
    match face {
        0 => {
            // U
            cycle4(s, 8, 16, 20, 4);
            cycle4(s, 9, 17, 21, 5);
        }
        1 => {
            // R
            cycle4(s, 1, 22, 13, 9);
            cycle4(s, 3, 20, 15, 11);
        }
        2 => {
            // F
            cycle4(s, 2, 4, 13, 19);
            cycle4(s, 3, 6, 12, 17);
        }
        3 => {
            // D
            cycle4(s, 10, 6, 22, 18);
            cycle4(s, 11, 7, 23, 19);
        }
        4 => {
            // L
            cycle4(s, 0, 8, 12, 23);
            cycle4(s, 2, 10, 14, 21);
        }
        5 => {
            // B
            cycle4(s, 1, 16, 14, 7);
            cycle4(s, 0, 18, 15, 5);
        }
        _ => {}
    }
}

pub fn parse_single_move(token: &str) -> Result<(usize, usize), String> {
    let bytes = token.as_bytes();
    let face = bytes
        .first()
        .and_then(|c| VALID_COLORS.iter().position(|v| v == c));
    let turns = match bytes.get(1..) {
        Some([]) => Some(1),
        Some(b"2") => Some(2),
        Some(b"'") => Some(3),
        _ => None,
    };
    face.zip(turns)
        .ok_or_else(|| format!("解法に不正な回転記号「{token}」が含まれています。"))
}

pub fn apply_single_move_3x3(state: &[u8; 54], token: &str) -> Result<[u8; 54], String> {
    let (face, turns) = parse_single_move(token)?;
    let mut next = *state;
    for _ in 0..turns {
        rotate_face_3x3_cw(&mut next, face);
    }
    Ok(next)
}

pub fn apply_single_move_2x2(state: &[u8; 24], token: &str) -> Result<[u8; 24], String> {
    let (face, turns) = parse_single_move(token)?;
    let mut next = *state;
    for _ in 0..turns {
        rotate_face_2x2_cw(&mut next, face);
    }
    Ok(next)
}

fn opposite_color(c: u8) -> Option<u8> {
    match c {
        b'U' => Some(b'D'),
        b'D' => Some(b'U'),
        b'R' => Some(b'L'),
        b'L' => Some(b'R'),
        b'F' => Some(b'B'),
        b'B' => Some(b'F'),
        _ => None,
    }
}

fn is_valid_corner_triple_2x2(c0: u8, c1: u8, c2: u8) -> bool {
    for [i0, i1, i2] in CORNERS_2X2 {
        let h0 = SOLVED_2X2[i0];
        let h1 = SOLVED_2X2[i1];
        let h2 = SOLVED_2X2[i2];
        if (c0 == h0 && c1 == h1 && c2 == h2)
            || (c0 == h1 && c1 == h2 && c2 == h0)
            || (c0 == h2 && c1 == h0 && c2 == h1)
        {
            return true;
        }
    }
    false
}

pub fn is_valid_solved_2x2_any_orientation(state: &[u8; 24]) -> bool {
    let mut seen_mask = 0u8;
    for f in 0..6 {
        let base = f * 4;
        let c = state[base];
        let Some(pos) = VALID_COLORS.iter().position(|&v| v == c) else {
            return false;
        };
        if state[base + 1] != c || state[base + 2] != c || state[base + 3] != c {
            return false;
        }
        seen_mask |= 1 << pos;
    }
    if seen_mask != 0b11_1111 {
        return false;
    }

    // DBL スロット (14, 23, 18) の 3 色が右手系標準配色の有効トリプルに属すること
    let d_col = state[14];
    let b_col = state[23];
    let l_col = state[18];
    if !is_valid_corner_triple_2x2(d_col, b_col, l_col) {
        return false;
    }

    let (Some(u_col), Some(f_col), Some(r_col)) = (
        opposite_color(d_col),
        opposite_color(b_col),
        opposite_color(l_col),
    ) else {
        return false;
    };

    let mut relabeled = [0u8; 24];
    for (idx, &ch) in state.iter().enumerate() {
        relabeled[idx] = if ch == u_col {
            b'U'
        } else if ch == r_col {
            b'R'
        } else if ch == f_col {
            b'F'
        } else if ch == d_col {
            b'D'
        } else if ch == l_col {
            b'L'
        } else {
            b'B'
        };
    }
    &relabeled == SOLVED_2X2
}

pub fn verify_result_data(
    initial_state: &str,
    include_orientation: bool,
    initial_centers: Option<[i32; 6]>,
    data: &ResultData,
) -> Result<(), String> {
    if initial_state.len() != 54 && initial_state.len() != 24 {
        return Err("初期盤面の文字数が不正です。".into());
    }
    if data.states.len() != data.moves.len() + 1 {
        return Err("解法の盤面履歴長が手順数と一致しません。".into());
    }
    if data.states[0] != initial_state {
        return Err("解法の開始盤面が入力盤面と一致しません。".into());
    }

    let mut prev_end = 0usize;
    for p in &data.phases {
        if p.name.trim().is_empty() || p.start > p.end || p.end > data.moves.len() {
            return Err("解法のフェーズ区間が不正です。".into());
        }
        if p.start < prev_end {
            return Err("解法のフェーズ区間が重複または逆順です。".into());
        }
        prev_end = p.end;
    }

    if initial_state.len() == 54 {
        let mut cur: [u8; 54] = initial_state
            .as_bytes()
            .try_into()
            .map_err(|_| "初期盤面の変換に失敗しました。".to_string())?;
        let mut centers = initial_centers.map(|c| c.map(|v| v.rem_euclid(4)));

        for (i, mv) in data.moves.iter().enumerate() {
            let (face, turns) = parse_single_move(mv)?;
            for _ in 0..turns {
                rotate_face_3x3_cw(&mut cur, face);
            }
            if let Some(ref mut c) = centers {
                c[face] = (c[face] + turns as i32) % 4;
            }
            if data.states[i + 1].as_bytes() != &cur[..] {
                return Err(format!(
                    "手順 {} ({}) 適用後の盤面が不整合です。",
                    i + 1,
                    mv
                ));
            }
        }
        if data.state.as_bytes() != &cur[..] {
            return Err("最終盤面と遷移履歴の末尾が一致しません。".into());
        }
        if &cur != SOLVED_3X3 {
            return Err("独立検算の結果、3×3 盤面が揃っていません。".into());
        }
        if include_orientation {
            if let Some(c) = centers {
                if c.iter().any(|&v| v != 0) {
                    return Err("独立検算の結果、センターの向きが揃っていません。".into());
                }
            }
        }
    } else {
        let mut cur: [u8; 24] = initial_state
            .as_bytes()
            .try_into()
            .map_err(|_| "初期盤面の変換に失敗しました。".to_string())?;

        for (i, mv) in data.moves.iter().enumerate() {
            let (face, turns) = parse_single_move(mv)?;
            for _ in 0..turns {
                rotate_face_2x2_cw(&mut cur, face);
            }
            if data.states[i + 1].as_bytes() != &cur[..] {
                return Err(format!(
                    "手順 {} ({}) 適用後の盤面が不整合です。",
                    i + 1,
                    mv
                ));
            }
        }
        if data.state.as_bytes() != &cur[..] {
            return Err("最終盤面と遷移履歴の末尾が一致しません。".into());
        }
        let solved = if include_orientation {
            &cur == SOLVED_2X2
        } else {
            is_valid_solved_2x2_any_orientation(&cur)
        };
        if !solved {
            return Err("独立検算の結果、2×2 盤面が揃っていません。".into());
        }
    }

    Ok(())
}
