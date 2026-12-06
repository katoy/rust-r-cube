use rubiks_cube_3x3::cube::{Color, Cube, Face, Move};
use rubiks_cube_3x3::kociemba::coord::{Corner, Edge, RawCube};
use rubiks_cube_3x3::kociemba::search::{idx_to_move, is_redundant};
use rubiks_cube_3x3::kociemba::{PruningTable, Search};
use rubiks_cube_3x3::solver::{
    apply_rot_to_face, apply_supercube_fixes, get_buffer_face, get_setup_to_up, is_opposite_face,
    solve, SolverState,
};

// ==================== SolverState Tests ====================

#[test]
fn test_solver_state_lifecycle() {
    let cube = Cube::new();
    let mut state = SolverState::new(&cube, 20, false);
    assert!(state.error().is_none());
    assert_eq!(state.estimate_progress(), 0.5);

    state.process_chunk(1);
    assert!(state.finished);
    assert_eq!(state.estimate_progress(), 1.0);
    assert!(state.get_solution().is_some());

    // 完了後の複数回呼び出し
    let (p, f) = state.process_chunk(1);
    assert_eq!(p, 0);
    assert!(f);
}

#[test]
fn test_solver_state_scrambled() {
    let mut cube = Cube::new();
    cube.apply_move(Move::R);
    let mut state = SolverState::new(&cube, 20, false);
    state.process_chunk(1);
    assert!(state.get_solution().unwrap().found);
}

// ==================== Kociemba Coord & Table Tests ====================

#[test]
fn test_raw_cube_initial() {
    let rc = RawCube::default();
    assert_eq!(rc.cp[0], Corner::UFR);
    assert_eq!(rc.co[0], 0);
    assert_eq!(rc.ep[0], Edge::UR);
}

#[test]
fn test_raw_cube_symmetry() {
    let mut rc = RawCube::default();
    // Twist
    for t in [0, 100, 2186] {
        rc.set_twist(t);
        assert_eq!(rc.get_twist(), t);
    }
    // Flip
    for f in [0, 50, 2047] {
        rc.set_flip(f);
        assert_eq!(rc.get_flip(), f);
    }
    // Slice
    for s in [0, 30, 494] {
        rc.set_ud_slice(s);
        assert_eq!(rc.get_ud_slice(), s);
    }
}

#[test]
fn test_pruning_tables_initial() {
    let pruning = PruningTable::get();
    assert_eq!(pruning.get_twist_slice(0, 0), 0);
    assert_eq!(pruning.get_flip_slice(0, 0), 0);
    assert_eq!(pruning.get_cp_slice(0, 0), 0);
    assert_eq!(pruning.get_ep8_slice(0, 0), 0);
    // 旧 x2 対称還元で過大評価されていた状態の真値を検証
    assert_eq!(pruning.get_twist_slice(442, 58), 4);
}

#[test]
fn test_fail_solution_does_not_misreport_odd_cp_parity() {
    let mut cube = Cube::new();
    cube.apply_move(Move::R);
    // max_depth = 0 では解けないが、正常な奇置換盤面なので方位パリティ異常にはならない
    let res = solve(&cube, 0, false);
    assert!(!res.found);
    assert!(!res.message.contains("方位パリティが異常"));
}

#[test]
fn test_kociemba_no_redundant_adjacent_or_inverse_opposite_moves() {
    let kociemba_face = |m: Move| -> usize {
        match m {
            Move::U | Move::U2 | Move::Up => 0,
            Move::R | Move::R2 | Move::Rp => 1,
            Move::F | Move::F2 | Move::Fp => 2,
            Move::D | Move::D2 | Move::Dp => 3,
            Move::L | Move::L2 | Move::Lp => 4,
            Move::B | Move::B2 | Move::Bp => 5,
            _ => unreachable!(),
        }
    };
    let mut search = Search::new();
    for seq in [
        [Move::R, Move::U, Move::F, Move::D, Move::L, Move::B].as_slice(),
        [Move::D, Move::R, Move::L, Move::F2, Move::B, Move::U].as_slice(),
        [Move::U, Move::R2, Move::F, Move::D, Move::L, Move::B2].as_slice(),
    ] {
        let mut cube = Cube::new();
        for &m in seq {
            cube.apply_move(m);
        }
        let rc = RawCube::from_cube(&cube).unwrap();
        let sol = search.solve(&rc, 20).expect("should solve");
        for w in sol.windows(2) {
            let f1 = kociemba_face(w[0]);
            let f2 = kociemba_face(w[1]);
            assert_ne!(f1, f2, "consecutive same-face moves in {:?}", sol);
            assert!(
                !is_redundant(f2, f1),
                "redundant opposite-face order in {:?}",
                sol
            );
        }
    }
}

#[test]
fn test_search_helpers() {
    assert_eq!(idx_to_move(0), Move::U);
    assert!(!is_redundant(3, 0)); // U then D is OK
    assert!(is_redundant(0, 3)); // D then U is redundant
}

// ==================== Solver Coordination & Fixes Tests ====================

#[test]
fn test_opposite_face_checks() {
    assert!(is_opposite_face(Face::Up, Face::Down));
    assert!(!is_opposite_face(Face::Up, Face::Front));
}

#[test]
fn test_get_setup_to_up() {
    for f in Face::all() {
        let setup = get_setup_to_up(f);
        let mut cube = Cube::new();
        for &m in &setup {
            cube.apply_move(m);
        }
        assert_eq!(apply_rot_to_face(f, &setup), Face::Up);
    }
}

#[test]
fn test_get_buffer_face_all() {
    let pairs = [
        (Face::Up, Face::Down),
        (Face::Front, Face::Back),
        (Face::Left, Face::Right),
    ];
    for (f1, f2) in pairs {
        let buffer = get_buffer_face(f1, f2);
        assert!(!is_opposite_face(f1, buffer));
        assert!(!is_opposite_face(f2, buffer));
    }
}

// ==================== Debug Logging Coverage (SOLVER_DEBUG=1) ====================

#[test]
fn test_solver_debug_all_paths() {
    std::env::set_var("SOLVER_DEBUG", "1");
    let mut cube = Cube::new();

    // Path 1: Solved
    let _ = solve(&cube, 20, false);

    // Path 2: Color solved, orientation mismatch
    cube.stickers[4].orientation = 2;
    let _ = solve(&cube, 20, false);

    // Path 3: Scrambled
    let mut cube2 = Cube::new();
    cube2.apply_move(Move::R);
    let _ = solve(&cube2, 20, false);

    // Path 4: Fixes trigger
    let mut cube3 = Cube::new();
    cube3.stickers[4].orientation = 1;
    cube3.stickers[13].orientation = 1;
    let mut search = Search::new();
    let _ = apply_supercube_fixes(&cube3, &mut search);

    // Path 5: Odd parity ColorOnly log inside try_solve_with_rotation
    let mut odd_cube = Cube::new();
    odd_cube.stickers[4].orientation = 1;
    odd_cube.force_sync_orientation_to_pieces();
    let _ = rubiks_cube_3x3::solver::try_solve_with_rotation(
        &odd_cube,
        &[],
        &[],
        20,
        false,
        &mut search,
    );

    std::env::remove_var("SOLVER_DEBUG");
}

// ==================== Edge Case & Error Coverage ====================

#[test]
fn test_solver_error_conditions() {
    let cube = Cube::new();
    // Depth 0 on solved cube
    assert!(solve(&cube, 0, false).found);

    // Invalid cube state
    let mut invalid = cube.clone();
    invalid.stickers[0].color = Color::Yellow;
    assert!(!solve(&invalid, 20, false).found);

    // Depth exceeded
    let mut scrambled = cube.clone();
    scrambled.scramble(10);
    let res = solve(&scrambled, 1, false);
    assert!(!res.found);
    assert!(res.message.contains("探索深度") || res.message.contains("解が見つかりません"));
}

#[test]
fn test_coord_fix_search_and_finalize_rlib_coverage() {
    use rubiks_cube_3x3::kociemba::coord::FaceCube;
    use rubiks_cube_3x3::kociemba::search::idx_to_move;
    use rubiks_cube_3x3::solver::fix::get_target_oris;
    use rubiks_cube_3x3::solver::{finalize_try_solve, finalize_with_fixes};

    // RawCube set_cp / set_ep8 / set_slice_p
    let mut rc = RawCube::default();
    for cp in [0, 17, 40319] {
        rc.set_cp(cp);
        assert_eq!(rc.get_cp(), cp);
    }
    for ep8 in [0, 42, 40319] {
        rc.set_ep8(ep8);
        assert_eq!(rc.get_ep8(), ep8);
    }
    for sp in [0, 5, 23] {
        rc.set_slice_p(sp);
        assert_eq!(rc.get_slice_p(), sp);
    }

    // FaceCube::from_cube & RawCube::from_cube invalid edge colors
    let mut bad_edge = Cube::new();
    bad_edge.stickers[5].color = Color::Gray;
    let fc = FaceCube::from_cube(&bad_edge);
    assert_eq!(fc.f[5], Color::Gray);
    assert!(RawCube::from_cube(&bad_edge).is_err());

    // fix.rs: get_target_oris fallback, apply_supercube_fixes break, apply_rot_to_face unsupported move
    let mut gray_center = Cube::new();
    gray_center.stickers[4].color = Color::Gray;
    assert_eq!(get_target_oris(&gray_center), vec![0, 0, 0, 0, 0, 0]);
    let mut odd = Cube::new();
    odd.stickers[Face::Up.start_index() + 4].orientation = 1;
    odd.force_sync_orientation_to_pieces();
    assert!(apply_supercube_fixes(&odd, &mut Search::default()).is_empty());
    assert_eq!(apply_rot_to_face(Face::Up, &[Move::R]), Face::Up);

    // Search max_nodes = 0 in search_phase1
    let mut s = Search::default();
    assert!(!s.search_phase1(1, 0, 0, 0, 99));
    s.max_nodes = 0;
    assert!(!s.search_phase1(1, 0, 0, 1, 99));
    let _ = idx_to_move(0);

    // finalize_try_solve / finalize_with_fixes runtime failure guards
    let mut un_cube = Cube::new();
    un_cube.apply_move(Move::R);
    assert!(finalize_try_solve(vec![], &un_cube, 20, false, &mut Search::default()).is_none());
    let mut ori_cube = Cube::new();
    ori_cube.stickers[4].orientation = 2;
    ori_cube.force_sync_orientation_to_pieces();
    assert!(finalize_with_fixes(vec![], &ori_cube, vec![], 20, false).is_none());

    // Odd center parity fail_solution path (with scrambled cube & tight depth)
    let mut odd_fail = Cube::new();
    odd_fail.stickers[4].orientation = 1;
    odd_fail.force_sync_orientation_to_pieces();
    odd_fail.apply_move(Move::R);
    odd_fail.apply_move(Move::U);
    let fail_res = solve(&odd_fail, 1, false);
    assert!(!fail_res.found);
    assert!(fail_res.message.contains("方位パリティ"));

    // attempt_search ColorOnly mutex fill path
    let mut odd_only = Cube::new();
    odd_only.stickers[4].orientation = 1;
    odd_only.force_sync_orientation_to_pieces();
    let reporter = rubiks_cube_3x3::solver::ProgressReporter::new(None);
    let _ = rubiks_cube_3x3::solver::attempt_search(&odd_only, 20, false, &reporter, None);
}

#[test]
#[should_panic(expected = "internal error: entered unreachable code")]
fn test_idx_to_move_unreachable_rlib() {
    use rubiks_cube_3x3::kociemba::search::idx_to_move;
    idx_to_move(99);
}
