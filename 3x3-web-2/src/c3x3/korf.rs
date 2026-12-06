use crate::coord::RawCube;
use crate::cube::apply;
use crate::search::{axis_tables, conjugate_axis, Search};
use crate::tables::{MoveTable, PruningTable};
use web_time::Instant;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KorfSolution {
    pub moves: Vec<usize>,
    pub is_optimal: bool,
}

#[derive(Clone, Copy)]
struct AxisCoords {
    t0: u16,
    f0: u16,
    s0: u16,
    t1: u16,
    f1: u16,
    s1: u16,
    t2: u16,
    f2: u16,
    s2: u16,
}

pub struct KorfSearch {
    start: Instant,
    budget_ms: u128,
    main_budget_ms: u128,
    pub nodes: u64,
    pub timed_out: bool,
    path: Vec<usize>,
    initial: RawCube,
    mt: &'static MoveTable,
    pt: &'static PruningTable,
    conj1: [usize; 18],
    conj2: [usize; 18],
}

impl KorfSearch {
    pub fn new(budget_ms: u32) -> Self {
        let b = budget_ms as u128;
        let main_b = if b > 100 {
            (b * 7 / 10).min(b - 50)
        } else {
            b * 7 / 10
        };
        let tables = axis_tables();
        Self {
            start: Instant::now(),
            budget_ms: b,
            main_budget_ms: main_b,
            nodes: 0,
            timed_out: false,
            path: Vec::with_capacity(32),
            initial: RawCube::default(),
            mt: MoveTable::get(),
            pt: PruningTable::get(),
            conj1: tables.conj_move[1],
            conj2: tables.conj_move[2],
        }
    }

    #[inline]
    fn exhausted(&mut self) -> bool {
        if self.timed_out {
            return true;
        }
        if self.budget_ms == 0
            || (self.nodes & 4095 == 0 && self.start.elapsed().as_millis() >= self.main_budget_ms)
        {
            self.timed_out = true;
            return true;
        }
        false
    }

    /// 3 軸共役の Twist/Slice および Flip/Slice 枝刈りテーブルによるアドミッシブル下界
    #[inline]
    fn heuristic(&self, c: &AxisCoords) -> u8 {
        self.pt
            .get_twist_slice(c.t0 as usize, c.s0 as usize)
            .max(self.pt.get_flip_slice(c.f0 as usize, c.s0 as usize))
            .max(self.pt.get_twist_slice(c.t1 as usize, c.s1 as usize))
            .max(self.pt.get_flip_slice(c.f1 as usize, c.s1 as usize))
            .max(self.pt.get_twist_slice(c.t2 as usize, c.s2 as usize))
            .max(self.pt.get_flip_slice(c.f2 as usize, c.s2 as usize))
    }

    fn init_coords(cube: &RawCube) -> AxisCoords {
        let c1 = conjugate_axis(cube, 1);
        let c2 = conjugate_axis(cube, 2);
        AxisCoords {
            t0: cube.get_twist(),
            f0: cube.get_flip(),
            s0: cube.get_ud_slice(),
            t1: c1.get_twist(),
            f1: c1.get_flip(),
            s1: c1.get_ud_slice(),
            t2: c2.get_twist(),
            f2: c2.get_flip(),
            s2: c2.get_ud_slice(),
        }
    }

    pub fn solve(&mut self, cube: &RawCube) -> Option<KorfSolution> {
        if *cube == RawCube::default() {
            return Some(KorfSolution {
                moves: Vec::new(),
                is_optimal: true,
            });
        }

        self.initial = *cube;
        let init = Self::init_coords(cube);
        let start_depth = self.heuristic(&init).max(1);

        // 下界値から順に完全最短手を反復深化探索 (IDA*)
        let max_depth = 12; // ブラウザのレスポンス内で探索可能な深さ
        for depth in start_depth..=max_depth {
            self.path.clear();
            if self.search(init, depth, 99) {
                return Some(KorfSolution {
                    moves: self.path.clone(),
                    is_optimal: true,
                });
            }
            if self.exhausted() {
                break;
            }
        }

        // 深さ制限または時間制限を超えた場合、Kociemba 2段階探索で確実に解を導出（残余予算内）
        let elapsed_ms = self.start.elapsed().as_millis() as u32;
        let remaining_ms = (self.budget_ms as u32).saturating_sub(elapsed_ms);
        if remaining_ms == 0 {
            return None;
        }
        let mut fallback = Search::new(remaining_ms);
        let sol = fallback.solve(cube)?;
        self.nodes += fallback.nodes;
        Some(KorfSolution {
            moves: sol,
            is_optimal: false,
        })
    }

    fn search(&mut self, c: AxisCoords, depth: u8, last_face: usize) -> bool {
        self.nodes += 1;
        if self.exhausted() {
            return false;
        }

        if depth == 0 {
            return c.t0 == 0
                && c.f0 == 0
                && c.s0 == 0
                && c.t1 == 0
                && c.f1 == 0
                && c.s1 == 0
                && c.t2 == 0
                && c.f2 == 0
                && c.s2 == 0
                && apply(&self.initial, &self.path) == RawCube::default();
        }

        let next_depth = depth - 1;
        for face in 0..6 {
            if redundant(face, last_face) {
                continue;
            }
            for turn in 0..3 {
                let m0 = face * 3 + turn;
                let ns0 = self.mt.ud_slice[c.s0 as usize][m0];
                let nt0 = self.mt.twist[c.t0 as usize][m0];

                let m1 = self.conj1[m0];
                let ns1 = self.mt.ud_slice[c.s1 as usize][m1];
                let nt1 = self.mt.twist[c.t1 as usize][m1];

                let m2 = self.conj2[m0];
                let ns2 = self.mt.ud_slice[c.s2 as usize][m2];
                let nt2 = self.mt.twist[c.t2 as usize][m2];

                let (nf0, nf1, nf2);
                if next_depth == 0 {
                    if nt0 != 0 || ns0 != 0 || nt1 != 0 || ns1 != 0 || nt2 != 0 || ns2 != 0 {
                        continue;
                    }
                    nf0 = self.mt.flip[c.f0 as usize][m0];
                    nf1 = self.mt.flip[c.f1 as usize][m1];
                    nf2 = self.mt.flip[c.f2 as usize][m2];
                    if nf0 != 0 || nf1 != 0 || nf2 != 0 {
                        continue;
                    }
                } else {
                    if self.pt.get_twist_slice(nt0 as usize, ns0 as usize) > next_depth
                        || self.pt.get_twist_slice(nt1 as usize, ns1 as usize) > next_depth
                        || self.pt.get_twist_slice(nt2 as usize, ns2 as usize) > next_depth
                    {
                        continue;
                    }
                    nf0 = self.mt.flip[c.f0 as usize][m0];
                    if self.pt.get_flip_slice(nf0 as usize, ns0 as usize) > next_depth {
                        continue;
                    }
                    nf1 = self.mt.flip[c.f1 as usize][m1];
                    if self.pt.get_flip_slice(nf1 as usize, ns1 as usize) > next_depth {
                        continue;
                    }
                    nf2 = self.mt.flip[c.f2 as usize][m2];
                    if self.pt.get_flip_slice(nf2 as usize, ns2 as usize) > next_depth {
                        continue;
                    }
                }

                let next_c = AxisCoords {
                    t0: nt0,
                    f0: nf0,
                    s0: ns0,
                    t1: nt1,
                    f1: nf1,
                    s1: ns1,
                    t2: nt2,
                    f2: nf2,
                    s2: ns2,
                };
                self.path.push(m0);
                if self.search(next_c, next_depth, face) {
                    return true;
                }
                self.path.pop();
                if self.timed_out {
                    return false;
                }
            }
        }
        false
    }
}

/// 群論的冗長手の判定（正規手順列 Canonical Move Sequence の強制）
fn redundant(face: usize, last: usize) -> bool {
    face == last || ((3..6).contains(&last) && face + 3 == last)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cube::{apply, parse_moves};

    #[test]
    fn test_korf_solved() {
        let cube = RawCube::default();
        let mut korf = KorfSearch::new(1000);
        let res = korf.solve(&cube).unwrap();
        assert!(res.moves.is_empty());
        assert!(res.is_optimal);
    }

    #[test]
    fn test_korf_short_scramble() {
        let cube = RawCube::default();
        let sc = parse_moves("R U R' F'").unwrap();
        let scrambled = apply(&cube, &sc);
        let mut korf = KorfSearch::new(3000);
        let sol = korf.solve(&scrambled).unwrap();
        assert_eq!(sol.moves.len(), 4); // 完全最短手4手
        assert!(sol.is_optimal);
        let final_cube = apply(&scrambled, &sol.moves);
        assert_eq!(final_cube, RawCube::default());
    }

    #[test]
    fn test_korf_medium_scramble_optimal() {
        // 深さ6〜7手のスクランブルも 3 軸 PDB 枝刈りにより IDA* で瞬時に最短解を導出
        let cube = RawCube::default();
        let sc = parse_moves("R U2 R' D F2 D'").unwrap();
        let scrambled = apply(&cube, &sc);
        let mut korf = KorfSearch::new(3000);
        let sol = korf.solve(&scrambled).unwrap();
        assert_eq!(sol.moves.len(), 6);
        assert!(sol.is_optimal);
        let final_cube = apply(&scrambled, &sol.moves);
        assert_eq!(final_cube, RawCube::default());
    }

    #[test]
    fn test_korf_low_budget_still_searches_ida_star() {
        // budget_ms <= 50 でも main_budget_ms が 0 にならず短いスクランブルを最適解決できること
        let sc = parse_moves("R U F'").unwrap();
        let scrambled = apply(&RawCube::default(), &sc);
        let mut korf = KorfSearch::new(30);
        assert!(korf.main_budget_ms > 0);
        let sol = korf.solve(&scrambled).unwrap();
        assert_eq!(sol.moves.len(), 3);
        assert!(sol.is_optimal);
        assert_eq!(apply(&scrambled, &sol.moves), RawCube::default());
    }

    #[test]
    fn test_korf_timeout_in_search() {
        let cube = RawCube::default();
        let mut korf = KorfSearch::new(1);
        korf.nodes = 4095;
        korf.start = Instant::now() - std::time::Duration::from_secs(1);
        let coords = KorfSearch::init_coords(&cube);
        assert!(!korf.search(coords, 2, 99));
        assert!(korf.timed_out);
    }

    #[test]
    fn test_korf_fallback_on_deep_scramble() {
        // 深さ12を超えるスクランブルではKociembaにフォールバックして解く
        let cube = RawCube::default();
        let sc = parse_moves("R U F B L D R U F B L D R").unwrap();
        let scrambled = apply(&cube, &sc);
        let mut korf = KorfSearch::new(30_000);
        korf.start = Instant::now();
        korf.timed_out = true; // タイムアウトフラグを直接立ててIDA*ループを即座にbreakさせフォールバックさせる
        let sol = korf.solve(&scrambled).unwrap();
        assert!(!sol.moves.is_empty());
        assert!(!sol.is_optimal);
    }

    #[test]
    fn test_korf_exhausted_and_redundant() {
        let mut korf = KorfSearch::new(0);
        korf.start = Instant::now() - std::time::Duration::from_millis(10);
        korf.nodes = 4096;
        assert!(korf.exhausted());
        // すでに timed_out = true の場合
        assert!(korf.exhausted());

        // redundant の全条件
        assert!(redundant(0, 0)); // face == last
        assert!(redundant(0, 3)); // 0 + 3 == 3 (UとD)
        assert!(redundant(1, 4)); // 1 + 3 == 4 (RとL)
        assert!(redundant(2, 5)); // 2 + 3 == 5 (FとB)
        assert!(!redundant(0, 1)); // UとRは非冗長
        assert!(!redundant(3, 0)); // DとU
    }

    #[test]
    fn test_korf_zero_budget_returns_none() {
        let cube = RawCube::default();
        let sc = parse_moves("R U F").unwrap();
        let scrambled = apply(&cube, &sc);
        let mut korf = KorfSearch::new(0);
        assert!(korf.solve(&scrambled).is_none());
    }

    #[test]
    fn test_korf_next_depth_zero_flip_prune() {
        // 2つのエッジだけ反転させた状態に U を回すと、U' (depth 1 -> next_depth 0) で twist/slice=0 かつ flip!=0 になる
        let mut flipped = RawCube::default();
        flipped.eo[0] = 1;
        flipped.eo[1] = 1;
        let state = apply(&flipped, &[0]);
        let mut korf = KorfSearch::new(1000);
        let c = KorfSearch::init_coords(&state);
        assert!(!korf.search(c, 1, 99));
    }
}
