pub mod coord;
pub mod search;
pub mod tables;

use self::coord::RawCube;
use self::search::Search;
use crate::cube::validation::CORNER_STICKERS;
use crate::cube::{Color, Cube, Move};
use std::sync::mpsc::Sender;
use std::sync::OnceLock;

/// デフォルトの最大探索深度
pub const DEFAULT_MAX_DEPTH: usize = 14;

/// ソルバーの結果
#[derive(Debug, Clone)]
pub struct Solution {
    pub moves: Vec<Move>,
    pub found: bool,
}

/// インクリメンタルソルバー用の状態
pub struct SolverState {
    initial_cube: Cube,
    target_rc: Option<RawCube>,
    max_depth: usize,
    ignore_orientation: bool,
    already_solved: bool,
    current_depth: usize,
    init_depth: usize,
    search: Option<Search>,
    solution: Option<Solution>,
    finished: bool,
}

static SOLVED_STATES: OnceLock<Vec<Cube>> = OnceLock::new();

/// 全24通りの向きの完成状態を取得（キャッシュ）
pub fn get_solved_states() -> &'static [Cube] {
    SOLVED_STATES.get_or_init(generate_all_solved_states)
}

fn generate_all_solved_states() -> Vec<Cube> {
    use rustc_hash::FxHashSet;
    use std::collections::VecDeque;
    let base = Cube::new();
    let mut states = Vec::new();
    let mut queue = VecDeque::new();
    let mut visited: FxHashSet<Cube> = FxHashSet::default();

    let base_norm = base.normalized();
    queue.push_back(base.clone());
    visited.insert(base_norm);
    states.push(base);

    // 基本回転 [(U, D'), (R, L'), (F, B')] を組み合わせて 24 通りの向きを生成
    let rotations = [
        [Move::U, Move::Dp],
        [Move::R, Move::Lp],
        [Move::F, Move::Bp],
    ];

    while let Some(current) = queue.pop_front() {
        for rot_moves in &rotations {
            let mut next = current.clone();
            for &mv in rot_moves {
                next.apply_move(mv);
            }

            let next_norm = next.normalized();
            if visited.insert(next_norm) {
                states.push(next.clone());
                queue.push_back(next);
            }
        }
    }
    states
}

pub fn is_fully_solved(cube: &Cube) -> bool {
    get_solved_states().contains(cube)
}

pub fn solve_with_progress(
    start_cube: &Cube,
    max_depth: usize,
    ignore_orientation: bool,
    progress_tx: Option<Sender<f32>>,
) -> Solution {
    if let Some(ref tx) = progress_tx {
        let _ = tx.send(0.0);
    }
    let res = solve(start_cube, max_depth, ignore_orientation);
    if let Some(ref tx) = progress_tx {
        let _ = tx.send(1.0);
    }
    res
}

fn prepare_target_raw_cube(start_cube: &Cube, ignore_orientation: bool) -> Option<RawCube> {
    if !ignore_orientation {
        return RawCube::from_cube(start_cube, &[0, 1, 2, 3, 4, 5]).ok();
    }

    // 24 通りの向きから DBL スロット ([6, 23, 10]) が基準の (D, B, L) 色に一致する唯一の向きを選ぶ
    let dbl = CORNER_STICKERS[7];
    let c0 = start_cube.stickers[dbl[0]].color;
    let c1 = start_cube.stickers[dbl[1]].color;
    let c2 = start_cube.stickers[dbl[2]].color;

    let ori = get_all_orientations().iter().find(|o| {
        c0 == Color::from_u8(o.face_map[1])
            && c1 == Color::from_u8(o.face_map[5])
            && c2 == Color::from_u8(o.face_map[2])
    })?;

    let mut color_map = [Color::Gray; 6];
    for (i, &orig_color_idx) in ori.face_map.iter().enumerate() {
        color_map[orig_color_idx as usize] = Color::from_u8(i as u8);
    }

    let mut remapped_cube = start_cube.clone();
    for sticker in remapped_cube.stickers.iter_mut() {
        if sticker.color != Color::Gray {
            sticker.color = color_map[sticker.color as usize];
        }
    }

    RawCube::from_cube(&remapped_cube, &[0, 1, 2, 3, 4, 5]).ok()
}

pub fn solve(start_cube: &Cube, max_depth: usize, ignore_orientation: bool) -> Solution {
    if ignore_orientation && start_cube.is_solved() {
        return Solution {
            moves: vec![],
            found: true,
        };
    }
    if !ignore_orientation && start_cube.is_solved_with_orientation() {
        return Solution {
            moves: vec![],
            found: true,
        };
    }

    let Some(rc) = prepare_target_raw_cube(start_cube, ignore_orientation) else {
        return Solution {
            moves: vec![],
            found: false,
        };
    };

    let mut search = Search::new();
    let result = if ignore_orientation {
        search.solve_urf(&rc, max_depth.min(11))
    } else {
        search.solve(&rc, max_depth)
    };

    if let Some(moves) = result {
        let mut check_cube = start_cube.clone();
        for &m in &moves {
            check_cube.apply_move(m);
        }
        let valid = if ignore_orientation {
            check_cube.is_solved()
        } else {
            check_cube.is_solved_with_orientation()
        };
        if valid {
            return Solution { moves, found: true };
        }
    }

    Solution {
        moves: vec![],
        found: false,
    }
}

struct Orientation {
    face_map: [u8; 6], // 現在の [U, D, L, R, F, B] 位置にある元の面インデックス
}

fn get_all_orientations() -> &'static [Orientation] {
    static ALL: OnceLock<Vec<Orientation>> = OnceLock::new();
    ALL.get_or_init(|| {
        use rustc_hash::FxHashSet;
        use std::collections::VecDeque;

        let mut result = Vec::with_capacity(24);
        let mut visited = FxHashSet::default();
        let mut queue = VecDeque::new();

        let start_cube = Cube::new();
        queue.push_back(start_cube.clone());
        visited.insert(start_cube);

        let generators = [
            [Move::U, Move::Dp], // Y
            [Move::R, Move::Lp], // X
            [Move::F, Move::Bp], // Z
        ];
        let face_test_indices = [0, 4, 8, 12, 16, 20];

        while let Some(curr_cube) = queue.pop_front() {
            let mut face_map = [0u8; 6];
            for (i, &idx) in face_test_indices.iter().enumerate() {
                face_map[i] = curr_cube.stickers[idx].color as u8;
            }
            result.push(Orientation { face_map });

            for gen in &generators {
                let mut next_cube = curr_cube.clone();
                for &m in gen {
                    next_cube.apply_move(m);
                }
                if visited.insert(next_cube.clone()) {
                    queue.push_back(next_cube);
                }
            }
        }

        result
    })
}

impl SolverState {
    pub fn new(start_cube: &Cube, max_depth: usize, ignore_orientation: bool) -> Self {
        if (ignore_orientation && start_cube.is_solved())
            || (!ignore_orientation && start_cube.is_solved_with_orientation())
        {
            return Self {
                initial_cube: start_cube.clone(),
                target_rc: None,
                max_depth,
                ignore_orientation,
                already_solved: true,
                current_depth: 0,
                init_depth: 0,
                search: None,
                solution: None,
                finished: false,
            };
        }

        let target_rc = prepare_target_raw_cube(start_cube, ignore_orientation);
        let effective_max = if ignore_orientation {
            max_depth.min(11)
        } else {
            max_depth
        };
        let (init_depth, search) = if let Some(ref rc) = target_rc {
            let s = Search::new();
            let h = s.initial_heuristic(rc, ignore_orientation);
            (h, Some(s))
        } else {
            (0, None)
        };

        Self {
            initial_cube: start_cube.clone(),
            target_rc,
            max_depth: effective_max,
            ignore_orientation,
            already_solved: false,
            current_depth: init_depth,
            init_depth,
            search,
            solution: None,
            finished: false,
        }
    }

    pub fn process_chunk(&mut self, _max_nodes: usize) -> (usize, bool) {
        if self.finished {
            return (0, true);
        }
        // 既に解決済みの場合
        if self.already_solved {
            self.solution = Some(Solution {
                moves: vec![],
                found: true,
            });
            self.finished = true;
            return (1, true);
        }

        let (Some(ref rc), Some(ref mut search)) = (self.target_rc, &mut self.search) else {
            self.solution = Some(Solution {
                moves: vec![],
                found: false,
            });
            self.finished = true;
            return (1, true);
        };

        if self.current_depth > self.max_depth {
            self.solution = Some(Solution {
                moves: vec![],
                found: false,
            });
            self.finished = true;
            return (1, true);
        }

        let before_nodes = search.nodes_count;
        if let Some(moves) = search.search_at_depth(rc, self.current_depth, self.ignore_orientation)
        {
            let mut check_cube = self.initial_cube.clone();
            for &m in &moves {
                check_cube.apply_move(m);
            }
            let valid = if self.ignore_orientation {
                check_cube.is_solved()
            } else {
                check_cube.is_solved_with_orientation()
            };
            if valid {
                self.solution = Some(Solution { moves, found: true });
                self.finished = true;
                let processed = search.nodes_count.saturating_sub(before_nodes).max(1);
                return (processed, true);
            }
        }

        let processed = search.nodes_count.saturating_sub(before_nodes).max(1);
        self.current_depth += 1;
        if self.current_depth > self.max_depth || search.nodes_count >= search.max_nodes {
            self.solution = Some(Solution {
                moves: vec![],
                found: false,
            });
            self.finished = true;
            return (processed, true);
        }

        (processed, false)
    }

    pub fn get_solution(&self) -> Option<Solution> {
        self.solution.clone()
    }

    pub fn estimate_progress(&self) -> f32 {
        if self.finished {
            return 1.0;
        }
        if self.already_solved {
            return 0.5;
        }
        let span = self.max_depth.saturating_sub(self.init_depth) + 1;
        let done = self.current_depth.saturating_sub(self.init_depth);
        (0.1 + 0.8 * (done as f32 / span.max(1) as f32)).min(0.95)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ignore_orientation_non_identity_1_move_regression() {
        // 全体 Y 回転 (U D') + R 1 手の盤面は、ignore_orientation == true で必ず 1 手解を返すこと
        let mut cube = Cube::new();
        cube.apply_move(Move::U);
        cube.apply_move(Move::Dp);
        cube.apply_move(Move::R);

        let sol = solve(&cube, 11, true);
        assert!(sol.found);
        assert_eq!(sol.moves.len(), 1);
        let mut check = cube.clone();
        check.apply_move(sol.moves[0]);
        assert!(check.is_solved());
    }

    #[test]
    fn test_mirror_corner_rejected_by_validation_and_from_cube() {
        // UFL [2, 16, 9] の F0(16) と L1(9) を入れ替えた鏡像コーナーを作成
        let mut cube = Cube::new();
        let f_col = cube.stickers[16].color;
        let l_col = cube.stickers[9].color;
        cube.stickers[16].color = l_col;
        cube.stickers[9].color = f_col;
        // 色数保持のため隣接と色を合わせるため、さらに UFR [3, 12, 17] の R0(12) と F1(17) も入替
        let r_col = cube.stickers[12].color;
        let f1_col = cube.stickers[17].color;
        cube.stickers[12].color = f1_col;
        cube.stickers[17].color = r_col;

        assert!(cube.is_valid_state().is_err());
        assert!(RawCube::from_cube(&cube, &[0, 1, 2, 3, 4, 5]).is_err());
    }

    #[test]
    fn test_file_roundtrip_preserves_solvability_with_orientation() {
        let mut cube = Cube::new();
        for mv in [Move::R, Move::U, Move::F2, Move::Lp, Move::D] {
            cube.apply_move(mv);
        }
        let saved = cube.to_file_format();
        let loaded = Cube::from_file_format(&saved).unwrap();
        assert!(loaded.is_valid_state().is_ok());
        let sol = solve(&loaded, 14, false);
        assert!(sol.found);
        let mut check = loaded.clone();
        for &m in &sol.moves {
            check.apply_move(m);
        }
        assert!(check.is_solved_with_orientation());
    }

    #[test]
    fn test_search_max_nodes_one_on_solved() {
        let mut search = Search::new();
        search.max_nodes = 1;
        let res = search.solve(&RawCube::default(), 11);
        assert_eq!(res, Some(Vec::new()));
    }

    #[test]
    fn test_solve_progress_none_gray_and_orientation_mismatch() {
        let mut cube = Cube::new();
        cube.apply_move(Move::R);
        let sol = solve_with_progress(&cube, 4, false, None);
        assert!(sol.found);

        // DBL 以外は Gray を含む場合（prepare_target_raw_cube 内の Gray スキップパス）
        let mut gray_cube = Cube::new();
        gray_cube.stickers[0].color = Color::Gray;
        let gray_sol = solve(&gray_cube, 4, true);
        assert!(!gray_sol.found);

        // 色は完成しているが向きが異なる場合（verify_solution の失敗パス）
        let mut mis = Cube::new();
        for s in &mut mis.stickers {
            s.orientation = 0;
        }
        assert!(!solve(&mis, 2, false).found);
    }

    #[test]
    fn test_solver_state_full_lifecycle() {
        // 1. 解決済みキューブ（ignore_orientation = true / false）
        let solved = Cube::new();
        for ignore in [true, false] {
            let mut st = SolverState::new(&solved, 11, ignore);
            assert!(st.get_solution().is_none());
            assert_eq!(st.estimate_progress(), 0.5);
            assert_eq!(st.process_chunk(100), (1, true));
            assert!(st.get_solution().unwrap().found);
            assert_eq!(st.estimate_progress(), 1.0);
            assert_eq!(st.process_chunk(100), (0, true));
        }

        // 2. 無効キューブ（target_rc == None）
        let mut bad = Cube::new();
        bad.stickers[0].color = Color::Gray;
        let mut st_bad = SolverState::new(&bad, 4, false);
        assert_eq!(st_bad.process_chunk(100), (1, true));
        assert!(!st_bad.get_solution().unwrap().found);

        let mut bad_dbl = Cube::new();
        bad_dbl.stickers[6].color = Color::Gray;
        assert!(!solve(&bad_dbl, 4, true).found);

        // 3. スクランブル済み（ignore_orientation = true / false）
        let mut scram = Cube::new();
        for m in [
            Move::R,
            Move::U,
            Move::Rp,
            Move::Up,
            Move::R,
            Move::U,
            Move::Rp,
            Move::Up,
        ] {
            scram.apply_move(m);
        }
        for ignore in [true, false] {
            let mut st = SolverState::new(&scram, 14, ignore);
            let prog = st.estimate_progress();
            assert!((0.1..1.0).contains(&prog));
            let mut steps = 0usize;
            while !st.process_chunk(100).1 {
                steps += 1;
            }
            assert!(steps >= 1);
            let sol = st.get_solution().unwrap();
            assert!(sol.found);
            let mut check = scram.clone();
            for &m in &sol.moves {
                check.apply_move(m);
            }
            assert!(if ignore {
                check.is_solved()
            } else {
                check.is_solved_with_orientation()
            });
        }

        // 4. max_depth < init_depth パス（5手スクランブルに対し max_depth = 0）
        let mut deep = Cube::new();
        for m in [Move::R, Move::U, Move::F, Move::L, Move::D] {
            deep.apply_move(m);
        }
        let mut st_shallow = SolverState::new(&deep, 0, false);
        assert_eq!(st_shallow.process_chunk(100), (1, true));
        assert!(!st_shallow.get_solution().unwrap().found);

        // 5. process_chunk 中で current_depth > max_depth になるパス（2手に対し max_depth = 1）
        let mut two = Cube::new();
        two.apply_move(Move::R);
        two.apply_move(Move::U);
        let mut st_fail = SolverState::new(&two, 1, false);
        let (_, done) = st_fail.process_chunk(100);
        assert!(done);
        assert!(!st_fail.get_solution().unwrap().found);

        // 6. SolverState で orientation 不一致により valid == false になるパス
        let mut mis = Cube::new();
        for s in &mut mis.stickers {
            s.orientation = 0;
        }
        let mut st_mis = SolverState::new(&mis, 1, false);
        assert!(!st_mis.process_chunk(100).1);
        assert!(st_mis.process_chunk(100).1);
        assert!(!st_mis.get_solution().unwrap().found);
    }
}
