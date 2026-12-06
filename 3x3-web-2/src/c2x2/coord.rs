use std::sync::OnceLock;

/// 2x2 コーナーピース (Kociemba順準拠)
/// 0: UFR, 1: UFL, 2: ULB, 3: UBR, 4: DFR, 5: DLF, 6: DBL, 7: DRB
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum Corner {
    UFR = 0,
    UFL = 1,
    ULB = 2,
    UBR = 3,
    DFR = 4,
    DLF = 5,
    DBL = 6,
    DRB = 7,
}

impl Corner {
    pub const ALL: [Corner; 8] = [
        Corner::UFR,
        Corner::UFL,
        Corner::ULB,
        Corner::UBR,
        Corner::DFR,
        Corner::DLF,
        Corner::DBL,
        Corner::DRB,
    ];

    #[inline]
    pub fn from_u8(v: u8) -> Self {
        match v & 7 {
            0 => Corner::UFR,
            1 => Corner::UFL,
            2 => Corner::ULB,
            3 => Corner::UBR,
            4 => Corner::DFR,
            5 => Corner::DLF,
            6 => Corner::DBL,
            _ => Corner::DRB,
        }
    }
}

/// 2x2 ルービックキューブの内部生表現
/// - cp: コーナーの配置 (Permutation: 0..7)
/// - co: コーナーの向き (Orientation: 0, 1, 2)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RawCube {
    pub cp: [Corner; 8],
    pub co: [u8; 8],
}

impl Default for RawCube {
    fn default() -> Self {
        Self {
            cp: Corner::ALL,
            co: [0; 8],
        }
    }
}

impl RawCube {
    /// 2つのキューブ操作を合成します。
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

    /// CP (Corner Permutation: 0..40319) を取得します。
    pub fn get_cp(&self) -> u16 {
        let mut idx = 0;
        for i in 0..7 {
            idx *= 8 - i;
            for j in (i + 1)..8 {
                if (self.cp[i] as u8) > (self.cp[j] as u8) {
                    idx += 1;
                }
            }
        }
        idx as u16
    }

    /// CP (0..40319) からコーナー配置を設定します。
    pub fn set_cp(&mut self, idx: u16) {
        let mut val = idx as usize;
        let mut available = [0, 1, 2, 3, 4, 5, 6, 7];
        for (i, cp) in self.cp.iter_mut().enumerate() {
            let fact = (1..=(7 - i)).product::<usize>().max(1);
            let p = val / fact;
            val %= fact;
            *cp = Corner::from_u8(available[p]);
            for k in p..7 - i {
                available[k] = available[k + 1];
            }
        }
    }

    /// Twist (Corner Orientation: 0..2186) を取得します。
    pub fn get_twist(&self) -> u16 {
        let mut idx = 0;
        for &co in self.co.iter().take(7) {
            idx = idx * 3 + co as usize;
        }
        idx as u16
    }

    /// Twist (0..2186) からコーナー向きを設定します。
    pub fn set_twist(&mut self, idx: u16) {
        let mut val = idx as usize;
        let mut sum = 0;
        for i in (0..7).rev() {
            self.co[i] = (val % 3) as u8;
            sum += self.co[i];
            val /= 3;
        }
        self.co[7] = (3 - (sum % 3)) % 3;
    }
}

// ----------------------------------------------------------------------------
// 基本回転の定義 (18手)
// ----------------------------------------------------------------------------

/// 基本6面の90°時計回り回転 (U, R, F, D, L, B)
pub fn basic_move_cube(face: usize) -> RawCube {
    let mut rc = RawCube::default();
    match face {
        0 => {
            // U面: UFR(0) <- UBR(3) <- ULB(2) <- UFL(1) (時計回りサイクル: 0->3->2->1)
            rc.cp[0] = Corner::UBR;
            rc.cp[1] = Corner::UFR;
            rc.cp[2] = Corner::UFL;
            rc.cp[3] = Corner::ULB;
            // U面回転では各ピースのU面ステッカーは上面のままなので向き変化は0
        }
        1 => {
            // R面: UFR(0), UBR(3), DRB(7), DFR(4) のサイクル (0->4->7->3)
            rc.cp[0] = Corner::DFR;
            rc.co[0] = 2;
            rc.cp[3] = Corner::UFR;
            rc.co[3] = 1;
            rc.cp[4] = Corner::DRB;
            rc.co[4] = 1;
            rc.cp[7] = Corner::UBR;
            rc.co[7] = 2;
        }
        2 => {
            // F面: UFL(1), UFR(0), DFR(4), DLF(5) のサイクル (1->0->4->5)
            rc.cp[0] = Corner::UFL;
            rc.co[0] = 1;
            rc.cp[1] = Corner::DLF;
            rc.co[1] = 2;
            rc.cp[4] = Corner::UFR;
            rc.co[4] = 2;
            rc.cp[5] = Corner::DFR;
            rc.co[5] = 1;
        }
        3 => {
            // D面: DFR(4) <- DLF(5) <- DBL(6) <- DRB(7) (時計回りサイクル: 4->5->6->7)
            rc.cp[4] = Corner::DLF;
            rc.cp[5] = Corner::DBL;
            rc.cp[6] = Corner::DRB;
            rc.cp[7] = Corner::DFR;
            // D面回転では各ピースのD面ステッカーは下面のままなので向き変化は0
        }
        4 => {
            // L面: ULB(2), UFL(1), DLF(5), DBL(6) のサイクル (2->1->5->6)
            rc.cp[1] = Corner::ULB;
            rc.co[1] = 1;
            rc.cp[2] = Corner::DBL;
            rc.co[2] = 2;
            rc.cp[5] = Corner::UFL;
            rc.co[5] = 2;
            rc.cp[6] = Corner::DLF;
            rc.co[6] = 1;
        }
        _ => {
            // B面: UBR(3), ULB(2), DBL(6), DRB(7) のサイクル (3->2->6->7)
            rc.cp[2] = Corner::UBR;
            rc.co[2] = 1;
            rc.cp[3] = Corner::DRB;
            rc.co[3] = 2;
            rc.cp[6] = Corner::ULB;
            rc.co[6] = 2;
            rc.cp[7] = Corner::DBL;
            rc.co[7] = 1;
        }
    }
    rc
}

/// 18種類の回転操作 (0..17) に対応する RawCube
pub fn move_cube_18(mv: usize) -> &'static RawCube {
    static MOVES: OnceLock<[RawCube; 18]> = OnceLock::new();
    &MOVES.get_or_init(|| {
        let mut table = [RawCube::default(); 18];
        for face in 0..6 {
            let m1 = basic_move_cube(face);
            let m2 = m1.multiply(&m1);
            let m3 = m2.multiply(&m1);
            table[face * 3] = m1;
            table[face * 3 + 1] = m2;
            table[face * 3 + 2] = m3;
        }
        table
    })[mv]
}

// ----------------------------------------------------------------------------
// 4グループ統合 Pruning Table 用のインデックス計算
// コーナー8個を4つの重複グループ（各4コーナー）に分け、各グループの
// 配置（8P4 = 1680通り）と向き（3^4 = 81通り）を統合したインデックス (1680 * 81 = 136,080) を算出します。
// ----------------------------------------------------------------------------

pub(crate) const GROUP_A_CORNERS: [Corner; 4] =
    [Corner::UFR, Corner::UFL, Corner::ULB, Corner::UBR];
pub(crate) const GROUP_B_CORNERS: [Corner; 4] =
    [Corner::DFR, Corner::DLF, Corner::DBL, Corner::DRB];
pub(crate) const GROUP_C_CORNERS: [Corner; 4] =
    [Corner::UFL, Corner::DFR, Corner::DLF, Corner::UBR];
pub(crate) const GROUP_D_CORNERS: [Corner; 4] =
    [Corner::UFR, Corner::ULB, Corner::DBL, Corner::DRB];

pub(crate) const TETRA_1_CORNERS: [Corner; 4] =
    [Corner::UFR, Corner::ULB, Corner::DLF, Corner::DRB];
pub(crate) const TETRA_2_CORNERS: [Corner; 4] =
    [Corner::UFL, Corner::UBR, Corner::DBL, Corner::DFR];

/// `<U, R, F>`（DBL=6 固定）用の 3 つの 4 コーナーグループ
pub(crate) const URF_GROUP_1: [Corner; 4] = [Corner::UFR, Corner::UFL, Corner::ULB, Corner::UBR];
pub(crate) const URF_GROUP_2: [Corner; 4] = [Corner::UFR, Corner::DFR, Corner::DLF, Corner::DRB];
pub(crate) const URF_GROUP_3: [Corner; 4] = [Corner::UFL, Corner::ULB, Corner::DFR, Corner::DRB];

/// X2 空間回転（U↔D, F↔B）におけるスロット番号の対応表
const X2_SLOT: [u8; 8] = [7, 6, 5, 4, 3, 2, 1, 0];
/// Y90 空間回転の逆写像（UFR←UFL←ULB←UBR, DFR←DLF←DBL←DRB）におけるスロット番号の対応表
const Y_INV_SLOT: [u8; 8] = [3, 0, 1, 2, 7, 4, 5, 6];
/// スロット 0..=7（DBL=6 除外）→ 7 要素連番 0..=6 への写像
pub(crate) const URF_SLOT_MAP: [u8; 8] = [0, 1, 2, 3, 4, 5, 255, 6];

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

/// X2 対称を使って上面 4 コーナー（A）のインデックスを `group_b` 空間へ写像する
#[inline]
pub(crate) fn group_a_via_x2_idx(rc: &RawCube, pos_of: &[u8; 8]) -> usize {
    let r0 = pos_of[Corner::UBR as usize] as usize;
    let r1 = pos_of[Corner::ULB as usize] as usize;
    let r2 = pos_of[Corner::UFL as usize] as usize;
    let r3 = pos_of[Corner::UFR as usize] as usize;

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

/// Y 90° 対称を使って `TETRA_2` のインデックスを `TETRA_1` 空間へ写像する
#[inline]
pub(crate) fn tetra2_via_y_idx(rc: &RawCube, pos_of: &[u8; 8]) -> usize {
    let r0 = pos_of[TETRA_2_CORNERS[0] as usize] as usize;
    let r1 = pos_of[TETRA_2_CORNERS[1] as usize] as usize;
    let r2 = pos_of[TETRA_2_CORNERS[2] as usize] as usize;
    let r3 = pos_of[TETRA_2_CORNERS[3] as usize] as usize;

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

/// `<U, R, F>`（DBL=6 固定）の 7 スロット `{0,1,2,3,4,5,7}` 用 4 コーナーインデックス (0..68,040)
#[inline]
pub(crate) fn urf_group_idx(rc: &RawCube, pos_of: &[u8; 8], corners: [Corner; 4]) -> usize {
    let r0 = pos_of[corners[0] as usize] as usize;
    let r1 = pos_of[corners[1] as usize] as usize;
    let r2 = pos_of[corners[2] as usize] as usize;
    let r3 = pos_of[corners[3] as usize] as usize;

    let perm_idx = perm4_of_7_idx(
        URF_SLOT_MAP[r0] as usize,
        URF_SLOT_MAP[r1] as usize,
        URF_SLOT_MAP[r2] as usize,
        URF_SLOT_MAP[r3] as usize,
    );
    let twist_idx = rc.co[r0] as usize * 27
        + rc.co[r1] as usize * 9
        + rc.co[r2] as usize * 3
        + rc.co[r3] as usize;
    perm_idx * 81 + twist_idx
}

/// 4グループすべての Pruning Table インデックスを 1 回の逆置換構築で算出
#[inline]
pub fn get_all_group_indices(rc: &RawCube) -> [usize; 4] {
    let pos_of = corner_positions(rc);
    [
        group_idx_from_pos(rc, &pos_of, GROUP_A_CORNERS),
        group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS),
        group_idx_from_pos(rc, &pos_of, GROUP_C_CORNERS),
        group_idx_from_pos(rc, &pos_of, GROUP_D_CORNERS),
    ]
}

/// Group A: UFR, UFL, ULB, UBR (上面4コーナー)
pub fn get_group_a_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_A_CORNERS)
}

/// Group B: DFR, DLF, DBL, DRB (下面4コーナー)
pub fn get_group_b_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS)
}

/// Group C: UFL, DFR, DLF, UBR (斜向4コーナー)
pub fn get_group_c_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_C_CORNERS)
}

/// Group D: UFR, ULB, DBL, DRB (対角4コーナー)
pub fn get_group_d_idx(rc: &RawCube) -> usize {
    let pos_of = corner_positions(rc);
    group_idx_from_pos(rc, &pos_of, GROUP_D_CORNERS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cp_and_twist_roundtrip_and_groups() {
        let mut rc = RawCube::default();
        for cp_idx in [0u16, 1, 12345, 40319] {
            rc.set_cp(cp_idx);
            assert_eq!(rc.get_cp(), cp_idx);
        }
        for twist_idx in [0u16, 1, 1093, 2186] {
            rc.set_twist(twist_idx);
            assert_eq!(rc.get_twist(), twist_idx);
        }
        let moved = rc.multiply(move_cube_18(3));
        assert_ne!(get_all_group_indices(&moved), [0, 0, 0, 0]);
        let _ = basic_move_cube(5);
    }
}
