use super::coord::{
    corner_positions, group_a_via_x2_idx, group_d_via_y_idx, group_idx_from_pos, move_cube_18,
    perm4_of_7_idx, perm4_of_8_idx, urf_group_idx, Corner, RawCube, GROUP_B_CORNERS,
    GROUP_C_CORNERS, URF_GROUP_1, URF_GROUP_2, URF_GROUP_3,
};
use std::collections::VecDeque;
use std::sync::OnceLock;

const FULL_4CORNER_STATES: usize = 136_080; // 8P4 * 3^4
const URF_4CORNER_STATES: usize = 68_040; // 7P4 * 3^4
/// `<U, R, F>`（face 0:U, 3:R, 4:F）の 9 手インデックス
const URF_MOVES: [usize; 9] = [0, 1, 2, 9, 10, 11, 12, 13, 14];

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

/// 向き固定（18 手）用 4-bit 対称統合 Pruning Table（計 136 KB）
pub struct PruningTable {
    pub group_a_b: Box<[u8]>,
    pub group_c_d: Box<[u8]>,
}

impl PruningTable {
    pub fn get() -> &'static PruningTable {
        static TABLE: OnceLock<PruningTable> = OnceLock::new();
        TABLE.get_or_init(|| PruningTable {
            group_a_b: generate_group_pruning_table(GROUP_B_CORNERS),
            group_c_d: generate_group_pruning_table(GROUP_C_CORNERS),
        })
    }

    #[inline]
    pub fn heuristic(&self, rc: &RawCube) -> usize {
        let pos_of = corner_positions(rc);
        let hb = get_nibble(
            &self.group_a_b,
            group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS),
        ) as usize;
        let ha = get_nibble(&self.group_a_b, group_a_via_x2_idx(rc, &pos_of)) as usize;
        let hc = get_nibble(
            &self.group_c_d,
            group_idx_from_pos(rc, &pos_of, GROUP_C_CORNERS),
        ) as usize;
        let hd = get_nibble(&self.group_c_d, group_d_via_y_idx(rc, &pos_of)) as usize;
        hb.max(ha).max(hc).max(hd)
    }

    #[inline]
    pub fn exceeds(&self, rc: &RawCube, depth: usize) -> bool {
        let pos_of = corner_positions(rc);
        if get_nibble(
            &self.group_a_b,
            group_idx_from_pos(rc, &pos_of, GROUP_B_CORNERS),
        ) as usize
            > depth
        {
            return true;
        }
        if get_nibble(&self.group_a_b, group_a_via_x2_idx(rc, &pos_of)) as usize > depth {
            return true;
        }
        if get_nibble(
            &self.group_c_d,
            group_idx_from_pos(rc, &pos_of, GROUP_C_CORNERS),
        ) as usize
            > depth
        {
            return true;
        }
        get_nibble(&self.group_c_d, group_d_via_y_idx(rc, &pos_of)) as usize > depth
    }
}

/// 向き固定なし（DBL 固定・`<U, R, F>` 9 手限定）専用 4-bit Pruning Table（計 102 KB）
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
        pos[0] as usize,
        pos[1] as usize,
        pos[2] as usize,
        pos[3] as usize,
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
    for (i, &m) in URF_MOVES.iter().enumerate() {
        let mv = move_cube_18(m);
        for (dst, &src_corner) in mv.cp.iter().enumerate() {
            let src = src_corner as usize;
            next_pos[i][src] = dst as u8;
            delta_co[i][src] = mv.co[dst];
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
        for i in 0..9 {
            let np = [
                next_pos[i][pos[0] as usize],
                next_pos[i][pos[1] as usize],
                next_pos[i][pos[2] as usize],
                next_pos[i][pos[3] as usize],
            ];
            let no = std::array::from_fn(|k| {
                let mut o = ori[k] + delta_co[i][pos[k] as usize];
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
    use crate::solver::coord::{
        corner_positions, group_idx_from_pos, RawCube, GROUP_A_CORNERS, GROUP_D_CORNERS,
    };

    #[test]
    fn test_symmetry_and_urf_pruning_consistency() {
        let pt = PruningTable::get();
        let urf_pt = UrfPruningTable::get();
        let solved = RawCube::default();
        assert_eq!(pt.heuristic(&solved), 0);
        assert_eq!(urf_pt.heuristic(&solved), 0);

        // X2 / Y90 対称マップが素朴生成と一致すること（全 18 手）
        let naive_a = generate_group_pruning_table(GROUP_A_CORNERS);
        let naive_d = generate_group_pruning_table(GROUP_D_CORNERS);

        let mut rc = RawCube::default();
        for m in [0, 9, 12, 3, 6, 15, 1, 10, 13] {
            rc = rc.multiply(move_cube_18(m));
            let pos = corner_positions(&rc);
            assert_eq!(
                get_nibble(&naive_a, group_idx_from_pos(&rc, &pos, GROUP_A_CORNERS)),
                get_nibble(&pt.group_a_b, group_a_via_x2_idx(&rc, &pos))
            );
            assert_eq!(
                get_nibble(&naive_d, group_idx_from_pos(&rc, &pos, GROUP_D_CORNERS)),
                get_nibble(&pt.group_c_d, group_d_via_y_idx(&rc, &pos))
            );
            let h = pt.heuristic(&rc);
            for k in 0..18 {
                assert!(h.abs_diff(pt.heuristic(&rc.multiply(move_cube_18(k)))) <= 1);
            }
        }

        // URF 9手テーブルの一貫性（DBL 固定の <U, R, F> 状態）
        let mut urf_rc = RawCube::default();
        for &m in &[0usize, 9, 12, 1, 10, 13, 2, 11, 14] {
            urf_rc = urf_rc.multiply(move_cube_18(m));
            let hu = urf_pt.heuristic(&urf_rc);
            for &k in &URF_MOVES {
                assert!(hu.abs_diff(urf_pt.heuristic(&urf_rc.multiply(move_cube_18(k)))) <= 1);
            }
        }
    }
}
