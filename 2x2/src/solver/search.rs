use super::coord::{move_cube_18, RawCube};
use super::tables::{PruningTable, UrfPruningTable};
use crate::cube::Move;

pub const DEFAULT_MAX_NODES: usize = 10_000_000;
/// `<U, R, F>` の face インデックス（`Move::ALL_MOVES` 上の 0:U, 3:R, 4:F）
const URF_FACES: [usize; 3] = [0, 3, 4];
const ALL_FACES: [usize; 6] = [0, 1, 2, 3, 4, 5];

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
    pub max_nodes: usize,
    pub nodes_count: usize,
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
            nodes_count: 0,
            solution: Vec::with_capacity(14),
        }
    }

    pub fn solve(&mut self, rc: &RawCube, max_depth: usize) -> Option<Vec<Move>> {
        self.solve_with_faces(rc, max_depth, &ALL_FACES, PruningTable::get())
    }

    /// DBL 固定状態に対し `<U, R, F>` の 3 面のみで最短解を探索する（最大 11 手）
    pub fn solve_urf(&mut self, rc: &RawCube, max_depth: usize) -> Option<Vec<Move>> {
        self.solve_with_faces(rc, max_depth, &URF_FACES, UrfPruningTable::get())
    }

    pub fn initial_heuristic(&self, rc: &RawCube, urf_only: bool) -> usize {
        if urf_only {
            UrfPruningTable::get().heuristic(rc)
        } else {
            PruningTable::get().heuristic(rc)
        }
    }

    /// 指定した単一の深さ `depth` のみ探索する（WASM チャンク分割用）
    pub fn search_at_depth(
        &mut self,
        rc: &RawCube,
        depth: usize,
        urf_only: bool,
    ) -> Option<Vec<Move>> {
        self.solution.clear();
        let found = if urf_only {
            self.ida_star(rc, depth, 255, &URF_FACES, UrfPruningTable::get())
        } else {
            self.ida_star(rc, depth, 255, &ALL_FACES, PruningTable::get())
        };
        if found {
            Some(self.solution.iter().map(|&m| Move::ALL_MOVES[m]).collect())
        } else {
            None
        }
    }

    fn solve_with_faces<T: HeuristicTable>(
        &mut self,
        rc: &RawCube,
        max_depth: usize,
        faces: &[usize],
        table: &T,
    ) -> Option<Vec<Move>> {
        self.nodes_count = 0;
        if *rc == RawCube::default() {
            return Some(Vec::new());
        }
        let init_h = table.heuristic(rc);
        for depth in init_h..=max_depth {
            self.solution.clear();
            if self.ida_star(rc, depth, 255, faces, table) {
                let moves = self.solution.iter().map(|&m| Move::ALL_MOVES[m]).collect();
                return Some(moves);
            }
            if self.nodes_count >= self.max_nodes {
                break;
            }
        }
        None
    }

    fn ida_star<T: HeuristicTable>(
        &mut self,
        rc: &RawCube,
        depth: usize,
        last_face: u8,
        faces: &[usize],
        table: &T,
    ) -> bool {
        if depth == 0 {
            if *rc == RawCube::default() {
                return true;
            }
            self.nodes_count += 1;
            return false;
        }

        self.nodes_count += 1;
        if self.nodes_count >= self.max_nodes {
            return false;
        }

        if table.exceeds(rc, depth) {
            return false;
        }

        if depth == 1 {
            for &face in faces {
                if redundant_face(face, last_face) {
                    continue;
                }
                for m_offset in 0..3 {
                    let m = face * 3 + m_offset;
                    let next_rc = rc.multiply(move_cube_18(m));
                    if next_rc == RawCube::default() {
                        self.solution.push(m);
                        return true;
                    }
                    self.nodes_count += 1;
                    if self.nodes_count >= self.max_nodes {
                        return false;
                    }
                }
            }
            return false;
        }

        for &face in faces {
            if redundant_face(face, last_face) {
                continue;
            }

            for m_offset in 0..3 {
                let m = face * 3 + m_offset;
                let next_rc = rc.multiply(move_cube_18(m));

                self.solution.push(m);
                if self.ida_star(&next_rc, depth - 1, face as u8, faces, table) {
                    return true;
                }
                self.solution.pop();
                if self.nodes_count >= self.max_nodes {
                    return false;
                }
            }
        }

        false
    }
}

#[inline(always)]
fn redundant_face(face: usize, last_face: u8) -> bool {
    // U(0) < D(1), L(2) < R(3), F(4) < B(5)
    face == last_face as usize || (face % 2 == 1 && (face - 1) == last_face as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_search_methods_and_limits_coverage() {
        let mut s = Search::default();
        let id = RawCube::default();
        assert_eq!(s.solve_urf(&id, 11), Some(Vec::new()));
        assert_eq!(s.initial_heuristic(&id, true), 0);
        assert_eq!(s.initial_heuristic(&id, false), 0);
        assert_eq!(s.search_at_depth(&id, 0, false), Some(Vec::new()));
        assert_eq!(s.search_at_depth(&id, 0, true), Some(Vec::new()));

        let one = id.multiply(move_cube_18(0)); // U
        assert_eq!(s.search_at_depth(&one, 0, false), None);
        assert_eq!(s.search_at_depth(&one, 1, false), Some(vec![Move::Up]));
        assert_eq!(s.search_at_depth(&one, 1, true), Some(vec![Move::Up]));

        // 2手状態（U + R'）で depth=1 は全手試して None（L163 網羅）
        let two = one.multiply(move_cube_18(11)); // U + R'
        assert_eq!(s.search_at_depth(&two, 1, false), None);

        // max_nodes 制限による打ち切り各パス（heuristic <= 1 の &one で depth == 1 内部にも入る）
        s.max_nodes = 1;
        assert_eq!(s.solve(&two, 5), None);
        s.max_nodes = 1;
        assert_eq!(s.solve_urf(&two, 5), None);
        for urf_only in [false, true] {
            s.max_nodes = 2;
            s.nodes_count = 0;
            assert_eq!(s.search_at_depth(&one, 1, urf_only), None);
            s.max_nodes = DEFAULT_MAX_NODES;
            s.nodes_count = 0;
            assert_eq!(s.search_at_depth(&one, 2, urf_only), None);
        }
        s.max_nodes = 5;
        s.nodes_count = 0;
        assert_eq!(s.search_at_depth(&two, 2, false), None);
        s.max_nodes = 1;
        s.nodes_count = 1;
        assert_eq!(s.search_at_depth(&two, 2, false), None);
    }
}
