use crate::cube::{Color, Cube, Move};
use std::sync::OnceLock;

/// コーナーピース (2x2)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Corner {
    UFL = 0,
    UFR,
    UBR,
    UBL,
    DFL,
    DFR,
    DBR,
    DBL,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RawCube {
    pub cp: [Corner; 8],
    pub co: [u8; 8],
}

impl RawCube {
    #[inline]
    pub fn multiply(&self, other: &RawCube) -> Self {
        let mut res = RawCube::default();
        for i in 0..8 {
            let src = other.cp[i] as usize;
            res.cp[i] = self.cp[src];
            let mut o = self.co[src] + other.co[i];
            if o >= 3 {
                o -= 3;
            }
            res.co[i] = o;
        }
        res
    }

    pub fn move_cube(mv: usize) -> &'static RawCube {
        static MOVE_CUBES: OnceLock<[RawCube; 6]> = OnceLock::new();
        &MOVE_CUBES.get_or_init(|| {
            let mut res = [RawCube::default(); 6];
            let moves = [Move::U, Move::D, Move::L, Move::R, Move::F, Move::B];
            for (i, &m) in moves.iter().enumerate() {
                let mut cube = Cube::new();
                crate::cube::rotation::apply_move(&mut cube, m);
                res[i] =
                    RawCube::from_cube(&cube, &[0, 1, 2, 3, 4, 5]).expect("Move generation failed");
            }
            res
        })[mv]
    }

    pub fn from_cube(cube: &Cube, face_map: &[u8; 6]) -> Result<RawCube, String> {
        let u = Color::from_u8(face_map[0]);
        let d = Color::from_u8(face_map[1]);
        let l = Color::from_u8(face_map[2]);
        let r = Color::from_u8(face_map[3]);
        let f = Color::from_u8(face_map[4]);
        let b = Color::from_u8(face_map[5]);

        // CORNER_STICKERS の順序 (U/D -> CW1 -> CW2) に合わせた時計回り配色定義
        let home_colors: [(Corner, [Color; 3]); 8] = [
            (Corner::UFL, [u, f, l]),
            (Corner::UFR, [u, r, f]),
            (Corner::UBR, [u, b, r]),
            (Corner::UBL, [u, l, b]),
            (Corner::DFL, [d, l, f]),
            (Corner::DFR, [d, f, r]),
            (Corner::DBR, [d, r, b]),
            (Corner::DBL, [d, b, l]),
        ];

        let mut rc = RawCube::default();
        let mut seen = [false; 8];
        let mut total_twist = 0usize;
        use crate::cube::validation::CORNER_STICKERS;

        for (i, &facelets) in CORNER_STICKERS.iter().enumerate() {
            let colors = [
                cube.stickers[facelets[0]].color,
                cube.stickers[facelets[1]].color,
                cube.stickers[facelets[2]].color,
            ];

            let mut matched: Option<(Corner, u8)> = None;
            'search: for &(piece, ref expected) in &home_colors {
                for ori in 0..3 {
                    if (0..3).all(|n| colors[(n + ori) % 3] == expected[n]) {
                        matched = Some((piece, ori as u8));
                        break 'search;
                    }
                }
            }

            let Some((piece, ori)) = matched else {
                return Err(format!(
                    "Invalid corner colors/chirality at {i}: {colors:?}"
                ));
            };
            if seen[piece as usize] {
                return Err(format!("Duplicate corner piece {piece:?} at slot {i}"));
            }
            seen[piece as usize] = true;
            rc.cp[i] = piece;
            rc.co[i] = ori;
            total_twist += ori as usize;
        }

        if !total_twist.is_multiple_of(3) {
            return Err("Invalid corner twist parity".to_string());
        }

        Ok(rc)
    }

    pub fn get_twist(&self) -> u16 {
        let mut twist = 0u16;
        for &co in &self.co[..7] {
            twist = twist * 3 + co as u16;
        }
        twist
    }

    pub fn set_twist(&mut self, mut twist: u16) {
        let mut twist_parity = 0;
        for i in (0..7).rev() {
            self.co[i] = (twist % 3) as u8;
            twist_parity += self.co[i];
            twist /= 3;
        }
        self.co[7] = (3 - (twist_parity % 3)) % 3;
    }

    pub fn get_cp(&self) -> u16 {
        let mut cp = 0u32;
        let p = self.cp.map(|c| c as u8);
        for i in 0..7 {
            let mut k = 0;
            for j in (i + 1)..8 {
                if p[j] < p[i] {
                    k += 1;
                }
            }
            cp = cp * (8 - i as u32) + k as u32;
        }
        cp as u16
    }

    pub fn set_cp(&mut self, cp: u16) {
        const FACT7: [u32; 7] = [5040, 720, 120, 24, 6, 2, 1];
        let mut available = [0u8, 1, 2, 3, 4, 5, 6, 7];
        let mut cp_u32 = cp as u32;
        let base = Self::default().cp;
        for i in 0..7 {
            let fact = FACT7[i];
            let idx = (cp_u32 / fact) as usize;
            self.cp[i] = base[available[idx] as usize];
            for k in idx..(7 - i) {
                available[k] = available[k + 1];
            }
            cp_u32 %= fact;
        }
        self.cp[7] = base[available[0] as usize];
    }
}

pub fn move_cube_18(mv_idx: usize) -> &'static RawCube {
    static MOVE_CUBES_18: OnceLock<[RawCube; 18]> = OnceLock::new();
    &MOVE_CUBES_18.get_or_init(|| {
        let mut moves = [RawCube::default(); 18];
        for mv in 0..6 {
            let base = RawCube::move_cube(mv);
            let r2 = base.multiply(base);
            let r3 = r2.multiply(base);
            moves[mv * 3] = *base;
            moves[mv * 3 + 1] = r2;
            moves[mv * 3 + 2] = r3;
        }
        moves
    })[mv_idx]
}

impl Default for RawCube {
    fn default() -> Self {
        Self {
            cp: [
                Corner::UFL,
                Corner::UFR,
                Corner::UBR,
                Corner::UBL,
                Corner::DFL,
                Corner::DFR,
                Corner::DBR,
                Corner::DBL,
            ],
            co: [0; 8],
        }
    }
}

pub(crate) const GROUP_A_CORNERS: [Corner; 4] =
    [Corner::UFL, Corner::UFR, Corner::UBR, Corner::UBL];
pub(crate) const GROUP_B_CORNERS: [Corner; 4] =
    [Corner::DFL, Corner::DFR, Corner::DBR, Corner::DBL];
pub(crate) const GROUP_C_CORNERS: [Corner; 4] =
    [Corner::UFL, Corner::UBR, Corner::DFL, Corner::DBR];
pub(crate) const GROUP_D_CORNERS: [Corner; 4] =
    [Corner::UFR, Corner::UBL, Corner::DFR, Corner::DBL];

/// `<U, R, F>`（DBL=7 固定）用の 3 つの 4 コーナーグループ（7 スロット {0..=6} 上）
pub(crate) const URF_GROUP_1: [Corner; 4] = [Corner::UFL, Corner::UFR, Corner::UBR, Corner::UBL];
pub(crate) const URF_GROUP_2: [Corner; 4] = [Corner::UFL, Corner::UFR, Corner::DFL, Corner::DFR];
pub(crate) const URF_GROUP_3: [Corner; 4] = [Corner::UBR, Corner::UBL, Corner::DFR, Corner::DBR];

/// X2 空間回転（U↔D, F↔B）におけるスロット写像（0:UFL↔7:DBL, 1:UFR↔6:DBR, 2:UBR↔5:DFR, 3:UBL↔4:DFL）
const X2_SLOT: [u8; 8] = [7, 6, 5, 4, 3, 2, 1, 0];
/// Y90 逆空間回転（1→0, 2→1, 3→2, 0→3, 5→4, 6→5, 7→6, 4→7）におけるスロット写像
const Y_INV_SLOT: [u8; 8] = [3, 0, 1, 2, 7, 4, 5, 6];

#[inline]
pub(crate) fn corner_positions(rc: &RawCube) -> [u8; 8] {
    let mut pos_of = [0u8; 8];
    for (p, &c) in rc.cp.iter().enumerate() {
        pos_of[c as usize] = p as u8;
    }
    pos_of
}

#[inline(always)]
pub(crate) fn perm4_of_8_idx(p0: usize, p1: usize, p2: usize, p3: usize) -> usize {
    let k0 = p0;
    let k1 = p1 - usize::from(p0 < p1);
    let k2 = p2 - usize::from(p0 < p2) - usize::from(p1 < p2);
    let k3 = p3 - usize::from(p0 < p3) - usize::from(p1 < p3) - usize::from(p2 < p3);
    ((k0 * 7 + k1) * 6 + k2) * 5 + k3
}

#[inline(always)]
pub(crate) fn perm4_of_7_idx(p0: usize, p1: usize, p2: usize, p3: usize) -> usize {
    let k0 = p0;
    let k1 = p1 - usize::from(p0 < p1);
    let k2 = p2 - usize::from(p0 < p2) - usize::from(p1 < p2);
    let k3 = p3 - usize::from(p0 < p3) - usize::from(p1 < p3) - usize::from(p2 < p3);
    ((k0 * 6 + k1) * 5 + k2) * 4 + k3
}

#[inline]
pub(crate) fn group_idx_from_pos(rc: &RawCube, pos_of: &[u8; 8], corners: [Corner; 4]) -> usize {
    let p0 = pos_of[corners[0] as usize] as usize;
    let p1 = pos_of[corners[1] as usize] as usize;
    let p2 = pos_of[corners[2] as usize] as usize;
    let p3 = pos_of[corners[3] as usize] as usize;
    let perm_idx = perm4_of_8_idx(p0, p1, p2, p3);
    let twist_idx = rc.co[p0] as usize * 27
        + rc.co[p1] as usize * 9
        + rc.co[p2] as usize * 3
        + rc.co[p3] as usize;
    perm_idx * 81 + twist_idx
}

/// X2 対称を使って Group A（上面 4 コーナー）のインデックスを `group_b` テーブル空間へ写像する
#[inline]
pub(crate) fn group_a_via_x2_idx(rc: &RawCube, pos_of: &[u8; 8]) -> usize {
    let r0 = pos_of[Corner::UBL as usize] as usize;
    let r1 = pos_of[Corner::UBR as usize] as usize;
    let r2 = pos_of[Corner::UFR as usize] as usize;
    let r3 = pos_of[Corner::UFL as usize] as usize;
    let perm_idx = perm4_of_8_idx(
        X2_SLOT[r0] as usize,
        X2_SLOT[r1] as usize,
        X2_SLOT[r2] as usize,
        X2_SLOT[r3] as usize,
    );
    let twist_idx = rc.co[r0] as usize * 27
        + rc.co[r1] as usize * 9
        + rc.co[r2] as usize * 3
        + rc.co[r3] as usize;
    perm_idx * 81 + twist_idx
}

/// Y90 対称を使って Group D（{UFR, UBL, DFR, DBL}）のインデックスを Group C テーブル空間へ写像する
#[inline]
pub(crate) fn group_d_via_y_idx(rc: &RawCube, pos_of: &[u8; 8]) -> usize {
    let r0 = pos_of[GROUP_D_CORNERS[0] as usize] as usize;
    let r1 = pos_of[GROUP_D_CORNERS[1] as usize] as usize;
    let r2 = pos_of[GROUP_D_CORNERS[2] as usize] as usize;
    let r3 = pos_of[GROUP_D_CORNERS[3] as usize] as usize;
    let perm_idx = perm4_of_8_idx(
        Y_INV_SLOT[r0] as usize,
        Y_INV_SLOT[r1] as usize,
        Y_INV_SLOT[r2] as usize,
        Y_INV_SLOT[r3] as usize,
    );
    let twist_idx = rc.co[r0] as usize * 27
        + rc.co[r1] as usize * 9
        + rc.co[r2] as usize * 3
        + rc.co[r3] as usize;
    perm_idx * 81 + twist_idx
}

/// `<U, R, F>`（DBL=7 固定）の 7 スロット `{0..=6}` 用 4 コーナーインデックス (0..68,040)
#[inline]
pub(crate) fn urf_group_idx(rc: &RawCube, pos_of: &[u8; 8], corners: [Corner; 4]) -> usize {
    let p0 = pos_of[corners[0] as usize] as usize;
    let p1 = pos_of[corners[1] as usize] as usize;
    let p2 = pos_of[corners[2] as usize] as usize;
    let p3 = pos_of[corners[3] as usize] as usize;
    let perm_idx = perm4_of_7_idx(p0, p1, p2, p3);
    let twist_idx = rc.co[p0] as usize * 27
        + rc.co[p1] as usize * 9
        + rc.co[p2] as usize * 3
        + rc.co[p3] as usize;
    perm_idx * 81 + twist_idx
}

/// グループA {UFL(0), UFR(1), UBR(2), UBL(3)} の位置と向きを統合したインデックス (0..136079) を取得します。
pub fn get_group_a_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_A_CORNERS)
}

/// グループB {DFL(4), DFR(5), DBR(6), DBL(7)} の位置と向きを統合したインデックス (0..136079) を取得します。
pub fn get_group_b_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS)
}

/// グループC {UFL(0), UBR(2), DFL(4), DBR(6)} の位置と向きを統合したインデックス (0..136079) を取得します。
pub fn get_group_c_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_C_CORNERS)
}

/// グループD {UFR(1), UBL(3), DFR(5), DBL(7)} の位置と向きを統合したインデックス (0..136079) を取得します。
pub fn get_group_d_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_D_CORNERS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cube::validation::CORNER_STICKERS;

    #[test]
    fn test_twist_and_cp_roundtrip() {
        let mut rc = RawCube::default();
        for twist in [0, 1, 42, 729, 2186] {
            rc.set_twist(twist);
            assert_eq!(rc.get_twist(), twist);
        }
        for cp in [0, 1, 7, 1234, 40319] {
            rc.set_cp(cp);
            assert_eq!(rc.get_cp(), cp);
        }
    }

    #[test]
    fn test_group_indices_solved_and_moved() {
        let id = RawCube::default();
        assert_eq!(get_group_a_idx(&id), 0);
        assert_eq!(
            get_group_b_idx(&id),
            136_079 - (136_079 - get_group_b_idx(&id))
        );
        let c0 = get_group_c_idx(&id);
        let d0 = get_group_d_idx(&id);

        let moved = id.multiply(move_cube_18(0)).multiply(move_cube_18(9));
        assert_ne!(get_group_a_idx(&moved), 0);
        assert_ne!(get_group_b_idx(&moved), get_group_b_idx(&id));
        assert_ne!(get_group_c_idx(&moved), c0);
        assert_ne!(get_group_d_idx(&moved), d0);
    }

    #[test]
    fn test_raw_cube_from_cube_duplicate_and_twist_errors() {
        // 重複コーナー
        let mut dup = Cube::new();
        for k in 0..3 {
            dup.stickers[CORNER_STICKERS[1][k]].color = dup.stickers[CORNER_STICKERS[0][k]].color;
        }
        assert!(RawCube::from_cube(&dup, &[0, 1, 2, 3, 4, 5]).is_err());

        // 捻じれパリティエラー (slot 0 を1回転)
        let mut twisted = Cube::new();
        let c0 = twisted.stickers[CORNER_STICKERS[0][0]].color;
        let c1 = twisted.stickers[CORNER_STICKERS[0][1]].color;
        let c2 = twisted.stickers[CORNER_STICKERS[0][2]].color;
        twisted.stickers[CORNER_STICKERS[0][0]].color = c1;
        twisted.stickers[CORNER_STICKERS[0][1]].color = c2;
        twisted.stickers[CORNER_STICKERS[0][2]].color = c0;
        assert!(RawCube::from_cube(&twisted, &[0, 1, 2, 3, 4, 5]).is_err());
    }
}
