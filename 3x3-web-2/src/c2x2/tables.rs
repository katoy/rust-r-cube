use super::coord::{
    corner_positions, group_a_via_x2_idx, group_idx_from_pos, move_cube_18, perm4_of_7_idx,
    perm4_of_8_idx, tetra2_via_y_idx, urf_group_idx, Corner, RawCube, GROUP_B_CORNERS,
    TETRA_1_CORNERS, URF_GROUP_1, URF_GROUP_2, URF_GROUP_3, URF_SLOT_MAP,
};
use std::collections::VecDeque;
use std::sync::OnceLock;

const FULL_4CORNER_STATES: usize = 136_080; // 8P4 * 3^4
const URF_4CORNER_STATES: usize = 68_040; // 7P4 * 3^4

#[inline(always)]
fn get_nibble(table: &[u8], idx: usize) -> u8 {
    (table[idx >> 1] >> ((idx & 1) << 2)) & 0x0f
}

fn pack_4bit(unpacked: &[u8]) -> Box<[u8]> {
    let mut packed = vec![0u8; unpacked.len().div_ceil(2)];
    for (idx, &val) in unpacked.iter().enumerate() {
        assert!(val <= 15, "2x2 4-bit pruning table value overflow: {val}");
        packed[idx >> 1] |= val << ((idx & 1) << 2);
    }
    packed.into_boxed_slice()
}

/// 向き固定（18 手）用 4-bit 対称統合 Pruning Table (計 136 KB)
/// - `group_b`: 下面 4 コーナー（X2 対称経由で上面 4 コーナーにも共有）
/// - `tetra`: テトラヘドロン 1 {UFR, ULB, DLF, DRB}（Y90 対称経由でテトラヘドロン 2 にも共有）
pub struct PruningTable {
    pub group_b: &'static [u8],
    pub tetra: Box<[u8]>,
}

impl PruningTable {
    /// Group B（下面4コーナー）4-bit パック表を単体で遅延初期化して取得する（LBL 第1層用）
    pub fn group_b() -> &'static [u8] {
        static GROUP_B: OnceLock<Box<[u8]>> = OnceLock::new();
        GROUP_B
            .get_or_init(|| generate_group_pruning_table(GROUP_B_CORNERS))
            .as_ref()
    }

    #[inline(always)]
    pub fn group_b_dist(idx: usize) -> u8 {
        get_nibble(Self::group_b(), idx)
    }

    pub fn get() -> &'static PruningTable {
        static TABLE: OnceLock<PruningTable> = OnceLock::new();
        TABLE.get_or_init(|| PruningTable {
            group_b: Self::group_b(),
            tetra: generate_group_pruning_table(TETRA_1_CORNERS),
        })
    }

    #[inline]
    pub fn heuristic(&self, rc: &RawCube) -> usize {
        let pos_of = corner_positions(rc);
        let hb = get_nibble(
            self.group_b,
            group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS),
        ) as usize;
        let ha = get_nibble(self.group_b, group_a_via_x2_idx(rc, &pos_of)) as usize;
        let ht1 = get_nibble(
            &self.tetra,
            group_idx_from_pos(rc, &pos_of, TETRA_1_CORNERS),
        ) as usize;
        let ht2 = get_nibble(&self.tetra, tetra2_via_y_idx(rc, &pos_of)) as usize;
        hb.max(ha).max(ht1).max(ht2)
    }

    #[inline]
    pub fn exceeds(&self, rc: &RawCube, depth: usize) -> bool {
        let pos_of = corner_positions(rc);
        if get_nibble(
            self.group_b,
            group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS),
        ) as usize
            > depth
        {
            return true;
        }
        if get_nibble(self.group_b, group_a_via_x2_idx(rc, &pos_of)) as usize > depth {
            return true;
        }
        if get_nibble(
            &self.tetra,
            group_idx_from_pos(rc, &pos_of, TETRA_1_CORNERS),
        ) as usize
            > depth
        {
            return true;
        }
        get_nibble(&self.tetra, tetra2_via_y_idx(rc, &pos_of)) as usize > depth
    }
}

/// 向き固定なし（DBL 固定・`<U, R, F>` 9 手限定）専用 4-bit Pruning Table (計 102 KB)
pub struct UrfPruningTable {
    pub g1: Box<[u8]>,
    pub g2: Box<[u8]>,
    pub g3: Box<[u8]>,
}

impl UrfPruningTable {
    pub fn get() -> &'static UrfPruningTable {
        static TABLE: OnceLock<UrfPruningTable> = OnceLock::new();
        TABLE.get_or_init(|| UrfPruningTable {
            g1: generate_urf_pruning_table(URF_GROUP_1),
            g2: generate_urf_pruning_table(URF_GROUP_2),
            g3: generate_urf_pruning_table(URF_GROUP_3),
        })
    }

    #[inline]
    pub fn heuristic(&self, rc: &RawCube) -> usize {
        let pos_of = corner_positions(rc);
        let h1 = get_nibble(&self.g1, urf_group_idx(rc, &pos_of, URF_GROUP_1)) as usize;
        let h2 = get_nibble(&self.g2, urf_group_idx(rc, &pos_of, URF_GROUP_2)) as usize;
        let h3 = get_nibble(&self.g3, urf_group_idx(rc, &pos_of, URF_GROUP_3)) as usize;
        h1.max(h2).max(h3)
    }

    #[inline]
    pub fn exceeds(&self, rc: &RawCube, depth: usize) -> bool {
        let pos_of = corner_positions(rc);
        if get_nibble(&self.g1, urf_group_idx(rc, &pos_of, URF_GROUP_1)) as usize > depth {
            return true;
        }
        if get_nibble(&self.g2, urf_group_idx(rc, &pos_of, URF_GROUP_2)) as usize > depth {
            return true;
        }
        get_nibble(&self.g3, urf_group_idx(rc, &pos_of, URF_GROUP_3)) as usize > depth
    }
}

#[inline(always)]
fn group_idx(pos: &[u8; 4], ori: &[u8; 4]) -> usize {
    let perm_idx = perm4_of_8_idx(
        pos[0] as usize,
        pos[1] as usize,
        pos[2] as usize,
        pos[3] as usize,
    );
    let twist_idx =
        ori[0] as usize * 27 + ori[1] as usize * 9 + ori[2] as usize * 3 + ori[3] as usize;
    perm_idx * 81 + twist_idx
}

#[inline(always)]
fn urf_idx(pos: &[u8; 4], ori: &[u8; 4]) -> usize {
    let perm_idx = perm4_of_7_idx(
        URF_SLOT_MAP[pos[0] as usize] as usize,
        URF_SLOT_MAP[pos[1] as usize] as usize,
        URF_SLOT_MAP[pos[2] as usize] as usize,
        URF_SLOT_MAP[pos[3] as usize] as usize,
    );
    let twist_idx =
        ori[0] as usize * 27 + ori[1] as usize * 9 + ori[2] as usize * 3 + ori[3] as usize;
    perm_idx * 81 + twist_idx
}

fn generate_group_pruning_table(corners: [Corner; 4]) -> Box<[u8]> {
    let mut next_pos = [[0u8; 8]; 18];
    let mut delta_co = [[0u8; 8]; 18];
    for m in 0..18 {
        let mv = move_cube_18(m);
        for (dst, &src_corner) in mv.cp.iter().enumerate() {
            let src = src_corner as usize;
            next_pos[m][src] = dst as u8;
            delta_co[m][src] = mv.co[dst];
        }
    }

    let start_pos = [
        corners[0] as u8,
        corners[1] as u8,
        corners[2] as u8,
        corners[3] as u8,
    ];
    let start_ori = [0u8; 4];

    let mut table = vec![255u8; FULL_4CORNER_STATES];
    table[group_idx(&start_pos, &start_ori)] = 0;

    let mut q = VecDeque::with_capacity(FULL_4CORNER_STATES);
    q.push_back((start_pos, start_ori, 0u8));
    let mut visited_count = 1;

    'bfs: while let Some((pos, ori, dist)) = q.pop_front() {
        let next_dist = dist + 1;
        for m in 0..18 {
            let np = [
                next_pos[m][pos[0] as usize],
                next_pos[m][pos[1] as usize],
                next_pos[m][pos[2] as usize],
                next_pos[m][pos[3] as usize],
            ];
            let no = std::array::from_fn(|k| {
                let mut o = ori[k] + delta_co[m][pos[k] as usize];
                if o >= 3 {
                    o -= 3;
                }
                o
            });
            let next_idx = group_idx(&np, &no);
            if table[next_idx] == 255 {
                table[next_idx] = next_dist;
                visited_count += 1;
                if visited_count == FULL_4CORNER_STATES {
                    break 'bfs;
                }
                q.push_back((np, no, next_dist));
            }
        }
    }
    assert_eq!(
        visited_count, FULL_4CORNER_STATES,
        "2x2 pruning table generation incomplete"
    );
    pack_4bit(&table)
}

fn generate_urf_pruning_table(corners: [Corner; 4]) -> Box<[u8]> {
    let mut next_pos = [[0u8; 8]; 9];
    let mut delta_co = [[0u8; 8]; 9];
    for m in 0..9 {
        let mv = move_cube_18(m);
        for (dst, &src_corner) in mv.cp.iter().enumerate() {
            let src = src_corner as usize;
            next_pos[m][src] = dst as u8;
            delta_co[m][src] = mv.co[dst];
        }
    }

    let start_pos = [
        corners[0] as u8,
        corners[1] as u8,
        corners[2] as u8,
        corners[3] as u8,
    ];
    let start_ori = [0u8; 4];

    let mut table = vec![255u8; URF_4CORNER_STATES];
    table[urf_idx(&start_pos, &start_ori)] = 0;

    let mut q = VecDeque::with_capacity(URF_4CORNER_STATES);
    q.push_back((start_pos, start_ori, 0u8));
    let mut visited_count = 1;

    'bfs: while let Some((pos, ori, dist)) = q.pop_front() {
        let next_dist = dist + 1;
        for m in 0..9 {
            let np = [
                next_pos[m][pos[0] as usize],
                next_pos[m][pos[1] as usize],
                next_pos[m][pos[2] as usize],
                next_pos[m][pos[3] as usize],
            ];
            let no = std::array::from_fn(|k| {
                let mut o = ori[k] + delta_co[m][pos[k] as usize];
                if o >= 3 {
                    o -= 3;
                }
                o
            });
            let next_idx = urf_idx(&np, &no);
            if table[next_idx] == 255 {
                table[next_idx] = next_dist;
                visited_count += 1;
                if visited_count == URF_4CORNER_STATES {
                    break 'bfs;
                }
                q.push_back((np, no, next_dist));
            }
        }
    }
    assert_eq!(
        visited_count, URF_4CORNER_STATES,
        "2x2 URF pruning table generation incomplete"
    );
    pack_4bit(&table)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::c2x2::coord::{
        corner_positions, group_idx_from_pos, RawCube, GROUP_A_CORNERS, GROUP_C_CORNERS,
        GROUP_D_CORNERS, TETRA_2_CORNERS,
    };
    use crate::c2x2::cube::{apply, scramble};

    #[test]
    fn test_fast_4corner_bfs_matches_rawcube_group_indices() {
        let pt = PruningTable::get();
        let urf_pt = UrfPruningTable::get();
        let solved = RawCube::default();
        assert_eq!(pt.heuristic(&solved), 0);
        assert_eq!(urf_pt.heuristic(&solved), 0);

        // X2 対称マップと素朴 GROUP_A テーブルが全テスト状態で一致すること
        let naive_a = generate_group_pruning_table(GROUP_A_CORNERS);
        let naive_t2 = generate_group_pruning_table(TETRA_2_CORNERS);

        for seed in 1..=20 {
            let sc = scramble(seed);
            let rc = apply(&RawCube::default(), &sc);
            let pos = corner_positions(&rc);
            assert_eq!(
                get_nibble(&naive_a, group_idx_from_pos(&rc, &pos, GROUP_A_CORNERS)),
                get_nibble(pt.group_b, group_a_via_x2_idx(&rc, &pos))
            );
            assert_eq!(
                get_nibble(&naive_t2, group_idx_from_pos(&rc, &pos, TETRA_2_CORNERS)),
                get_nibble(&pt.tetra, tetra2_via_y_idx(&rc, &pos))
            );

            // 18手全体での一貫性（|h(s) - h(s')| <= 1）
            let h = pt.heuristic(&rc);
            for m in 0..18 {
                let next = rc.multiply(move_cube_18(m));
                let nh = pt.heuristic(&next);
                assert!(h.abs_diff(nh) <= 1);
            }

            // URF 9手での一貫性（|h_urf(s) - h_urf(s')| <= 1）
            let hu = urf_pt.heuristic(&rc);
            for m in 0..9 {
                let next = rc.multiply(move_cube_18(m));
                let nhu = urf_pt.heuristic(&next);
                assert!(hu.abs_diff(nhu) <= 1);
            }
        }

        // 既存定数参照の確認
        let pos = corner_positions(&solved);
        assert_eq!(group_idx_from_pos(&solved, &pos, GROUP_A_CORNERS), 0);
        assert!(group_idx_from_pos(&solved, &pos, GROUP_C_CORNERS) < FULL_4CORNER_STATES);
        assert!(group_idx_from_pos(&solved, &pos, GROUP_D_CORNERS) < FULL_4CORNER_STATES);
    }
}
