use super::coord::{move_cube_18, Corner, RawCube};
use super::tables::{PruningTable, UrfPruningTable};
use std::collections::{HashSet, VecDeque};
use std::sync::OnceLock;

pub const DEFAULT_MAX_NODES: u64 = 10_000_000;
pub const MAX_DEPTH: usize = 14;
/// 向き固定なし（DBL コーナー固定・<U, R, F> のみ）のときの 2x2 神の数字（HTM）
pub const MAX_DEPTH_URF: usize = 11;

trait HeuristicTable {
    fn heuristic(&self, rc: &RawCube) -> usize;
    fn exceeds(&self, rc: &RawCube, depth: usize) -> bool;
}

impl HeuristicTable for PruningTable {
    #[inline]
    fn heuristic(&self, rc: &RawCube) -> usize {
        PruningTable::heuristic(self, rc)
    }
    #[inline]
    fn exceeds(&self, rc: &RawCube, depth: usize) -> bool {
        PruningTable::exceeds(self, rc, depth)
    }
}

impl HeuristicTable for UrfPruningTable {
    #[inline]
    fn heuristic(&self, rc: &RawCube) -> usize {
        UrfPruningTable::heuristic(self, rc)
    }
    #[inline]
    fn exceeds(&self, rc: &RawCube, depth: usize) -> bool {
        UrfPruningTable::exceeds(self, rc, depth)
    }
}

pub struct Search {
    pub max_nodes: u64,
    pub nodes: u64,
    pub timed_out: bool,
    start: Option<web_time::Instant>,
    budget_ms: Option<u128>,
    next_check_nodes: u64,
    solution: Vec<usize>,
}

impl Default for Search {
    fn default() -> Self {
        Self::new()
    }
}

impl Search {
    pub fn new() -> Self {
        Self {
            max_nodes: DEFAULT_MAX_NODES,
            nodes: 0,
            timed_out: false,
            start: None,
            budget_ms: None,
            next_check_nodes: 4096,
            solution: Vec::with_capacity(MAX_DEPTH),
        }
    }

    pub fn with_budget(mut self, budget_ms: u32) -> Self {
        self.budget_ms = Some(budget_ms as u128);
        self
    }

    /// 2x2 キューブの最短解を探索します。
    /// `include_orientation`:
    ///   - true: 標準向き（白上・赤右・緑前など）に完全一致する完成状態を目指す
    ///   - false: 6面が揃っていればどの向きでもよい最短解を探索
    pub fn solve(&mut self, rc: &RawCube, include_orientation: bool) -> Option<Vec<usize>> {
        self.nodes = 0;
        self.timed_out = false;
        self.next_check_nodes = 4096;
        self.start = Some(web_time::Instant::now());

        if *rc == RawCube::default() {
            return Some(Vec::new());
        }

        if include_orientation {
            self.solve_single_target(rc, MAX_DEPTH)
        } else {
            // 空間回転群は逆元で閉じているため rot * rc == default <=> rc == rot^-1 in orientations
            if is_solved_any_orientation(rc) {
                return Some(Vec::new());
            }

            // 2x2 では、向きを問わない最短手数は DBL コーナーを位置 6・向き 0 に合わせたときの
            // 最短手数と完全に一致する。O(1) LUT で正規化し、<U, R, F>（face 0..3）のみで探索する
            let oriented_rc = orient_fix_dbl(rc);
            self.solve_with_table(&oriented_rc, MAX_DEPTH_URF, 3, UrfPruningTable::get())
        }
    }

    /// 単一の目標状態（RawCube::default()）に対する IDA* 最短探索（18手）
    pub fn solve_single_target(&mut self, rc: &RawCube, max_depth: usize) -> Option<Vec<usize>> {
        self.solve_with_table(rc, max_depth, 6, PruningTable::get())
    }

    fn solve_with_table<T: HeuristicTable>(
        &mut self,
        rc: &RawCube,
        max_depth: usize,
        max_faces: usize,
        table: &T,
    ) -> Option<Vec<usize>> {
        if self.budget_ms == Some(0) {
            self.timed_out = true;
            return None;
        }
        let init_h = table.heuristic(rc);
        for depth in init_h..=max_depth {
            self.solution.clear();
            if self.ida_star(rc, depth, 255, max_faces, table) {
                return Some(self.solution.clone());
            }
            if self.nodes >= self.max_nodes || self.timed_out {
                break;
            }
        }
        None
    }

    #[inline]
    fn check_limits(&mut self) -> bool {
        if self.budget_ms == Some(0) || self.timed_out {
            self.timed_out = true;
            return true;
        }
        self.nodes += 1;
        if self.nodes >= self.max_nodes {
            return true;
        }
        if self.nodes >= self.next_check_nodes {
            self.next_check_nodes += 4096;
            if let (Some(start), Some(budget)) = (self.start, self.budget_ms) {
                if start.elapsed().as_millis() >= budget {
                    self.timed_out = true;
                    return true;
                }
            }
        }
        false
    }

    fn ida_star<T: HeuristicTable>(
        &mut self,
        rc: &RawCube,
        depth: usize,
        last_face: usize,
        max_faces: usize,
        table: &T,
    ) -> bool {
        if self.check_limits() {
            return false;
        }

        if depth == 0 {
            return *rc == RawCube::default();
        }

        if table.exceeds(rc, depth) {
            return false;
        }

        if depth == 1 {
            for face in 0..max_faces {
                if redundant_face(face, last_face) {
                    continue;
                }
                for m_offset in 0..3 {
                    let m = face * 3 + m_offset;
                    let next_rc = rc.multiply(move_cube_18(m));
                    if self.check_limits() {
                        return false;
                    }
                    if next_rc == RawCube::default() {
                        self.solution.push(m);
                        return true;
                    }
                }
            }
            return false;
        }

        for face in 0..max_faces {
            if redundant_face(face, last_face) {
                continue;
            }

            for m_offset in 0..3 {
                let m = face * 3 + m_offset;
                let next_rc = rc.multiply(move_cube_18(m));

                self.solution.push(m);
                if self.ida_star(&next_rc, depth - 1, face, max_faces, table) {
                    return true;
                }
                self.solution.pop();
                if self.timed_out || self.nodes >= self.max_nodes {
                    return false;
                }
            }
        }

        false
    }
}

#[inline(always)]
fn redundant_face(face: usize, last_face: usize) -> bool {
    // 同一面の連続回転および対面回転の逆順を排除（U-D, R-L, F-B）
    face == last_face
        || (face == 3 && last_face == 0)
        || (face == 4 && last_face == 1)
        || (face == 5 && last_face == 2)
}

/// 2x2 キューブの24通りの空間回転（Orientation）を取得します。
pub fn get_all_orientations() -> &'static [RawCube] {
    static ORIENTATIONS: OnceLock<Vec<RawCube>> = OnceLock::new();
    ORIENTATIONS.get_or_init(generate_all_orientations)
}

/// 24 空間回転のいずれかで完成状態と一致するかを O(24) 比較のみで判定する
#[inline]
pub fn is_solved_any_orientation(rc: &RawCube) -> bool {
    get_all_orientations().contains(rc)
}

/// `(cp[DBL] * 3 + co[DBL])` をキーにして、DBL コーナーを位置 6・向き 0 に固定する空間回転を O(1) で返す
fn dbl_fix_table() -> &'static [RawCube; 24] {
    static TABLE: OnceLock<[RawCube; 24]> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut table = [RawCube::default(); 24];
        for &rot in get_all_orientations() {
            // rot * x が DBL に DBL(6), ori=0 を置く <=> rot^-1 の DBL スロットが (c, o)
            let inv_rot = get_all_orientations()
                .iter()
                .find(|r| r.multiply(&rot) == RawCube::default())
                .copied()
                .unwrap();
            let c = inv_rot.cp[Corner::DBL as usize] as usize;
            let o = inv_rot.co[Corner::DBL as usize] as usize;
            table[c * 3 + o] = rot;
        }
        table
    })
}

/// DBL コーナー（位置 6・向き 0）基準に空間回転正規化した `RawCube` を O(1) で返す
#[inline]
pub fn orient_fix_dbl(rc: &RawCube) -> RawCube {
    let key = (rc.cp[Corner::DBL as usize] as usize) * 3 + rc.co[Corner::DBL as usize] as usize;
    dbl_fix_table()[key].multiply(rc)
}

fn generate_all_orientations() -> Vec<RawCube> {
    let rot_x = move_cube_18(3).multiply(move_cube_18(14));
    let rot_y = move_cube_18(0).multiply(move_cube_18(11));
    let rot_z = move_cube_18(6).multiply(move_cube_18(17));

    let generators = [rot_x, rot_y, rot_z];

    let mut list = Vec::with_capacity(24);
    let mut visited = HashSet::new();
    let mut q = VecDeque::new();

    let start = RawCube::default();
    visited.insert(start);
    list.push(start);
    q.push_back(start);

    while let Some(cur) = q.pop_front() {
        for gen in &generators {
            let next = cur.multiply(gen);
            if visited.insert(next) {
                list.push(next);
                q.push_back(next);
            }
        }
    }

    assert_eq!(list.len(), 24, "Failed to generate 24 cube orientations");
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::c2x2::cube;

    #[test]
    fn test_search_all_branches_and_limits() {
        // Default::default + solved inputs
        let mut s = Search::default();
        assert_eq!(s.solve(&RawCube::default(), true), Some(vec![]));
        let rot_x = move_cube_18(3).multiply(move_cube_18(14));
        assert_eq!(s.solve(&rot_x, false), Some(vec![]));

        // budget_ms == 0 early exit in solve_with_table
        let scrambled = cube::apply(&RawCube::default(), &cube::scramble(5));
        let mut s_zero = Search::new().with_budget(0);
        assert!(s_zero.solve(&scrambled, true).is_none());
        assert!(s_zero.timed_out);

        // max_nodes == 1 -> break in solve_with_table & check_limits node limit
        let mut s_one = Search {
            max_nodes: 1,
            ..Search::default()
        };
        assert!(s_one.solve(&scrambled, true).is_none());
        assert!(!s_one.timed_out);

        // check_limits: budget_ms == Some(0) inside ida_star
        assert!(!s_zero.ida_star(&scrambled, 1, 255, 6, PruningTable::get()));
        assert!(s_zero.timed_out);

        // check_limits: elapsed >= budget determinism
        let mut s_elapsed = Search::new().with_budget(1);
        s_elapsed.start = Some(web_time::Instant::now());
        s_elapsed.next_check_nodes = 1;
        std::thread::sleep(std::time::Duration::from_millis(3));
        assert!(!s_elapsed.ida_star(&scrambled, 2, 255, 6, PruningTable::get()));
        assert!(s_elapsed.timed_out);

        // depth == 0 via solve_single_target
        assert_eq!(s.solve_single_target(&RawCube::default(), 0), Some(vec![]));

        // depth == 1 limit exit + depth == 1 failure return false
        let one_move = *move_cube_18(0);
        let mut s_two = Search {
            max_nodes: 2,
            ..Search::default()
        };
        assert!(s_two.solve(&one_move, true).is_none());

        // Find a scramble whose heuristic < optimal depth (or fails depth 1 when h <= 1)
        let mut invalid_near = RawCube::default();
        invalid_near.cp.swap(0, 1);
        assert!(!s.ida_star(&invalid_near, 1, 255, 6, PruningTable::get()));

        // depth >= 2 inner loop early break when node limit reached
        let three_moves = cube::apply(&RawCube::default(), &[0, 3, 6]);
        let mut s_three = Search {
            max_nodes: 3,
            ..Search::default()
        };
        assert!(s_three.solve(&three_moves, true).is_none());

        // depth == 1: 同一面 (last_face == R) を禁止すると R 1手状態は他面で解けず false になる (L189)
        let r_move = *move_cube_18(3);
        assert!(!s.ida_star(&r_move, 1, 1, 6, PruningTable::get()));

        // check_limits: budget_ms == None でも next_check_nodes に到達できるパス (L147)
        let mut s_no_budget = Search::new();
        s_no_budget.start = Some(web_time::Instant::now());
        s_no_budget.next_check_nodes = 1;
        assert!(!s_no_budget.check_limits());

        // Solve multiple seeds to exercise depth == 1 failure in multi-depth search
        for seed in 1..=20 {
            let sc = cube::apply(&RawCube::default(), &cube::scramble(seed));
            assert!(s.solve(&sc, false).is_some());
        }
    }
}
