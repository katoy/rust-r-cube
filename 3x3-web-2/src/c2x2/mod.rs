pub mod coord;
pub mod cube;
pub mod lbl;
pub mod ortega;
pub mod search;
pub mod tables;

use crate::{PhaseInfo, ResultData};

/// 2x2 キューブを解き、解法手順と各ステップの盤面を含む `ResultData` を返します。
/// `algorithm`:
/// - "lbl": 初心者向け LBL法 (Layer-by-Layer: 完全1層 → OLL → PLL)
/// - "ortega": スピード解法 Ortega法 (1面色揃え → OLL → PBL)
/// - "optimal" (デフォルト): IDA* 最短探索 (最大11手)
pub fn verify_solution(
    rc: &coord::RawCube,
    moves: &[usize],
    include_orientation: bool,
) -> Result<(), String> {
    let result_cube = cube::apply(rc, moves);
    let is_solved = if include_orientation {
        result_cube == coord::RawCube::default()
    } else {
        search::is_solved_any_orientation(&result_cube)
    };

    if !is_solved {
        return Err("解法の検証に失敗しました。".into());
    }
    Ok(())
}

pub fn solve(
    state: &str,
    budget_ms: u32,
    include_orientation: bool,
    algorithm: &str,
) -> Result<ResultData, String> {
    let rc = cube::parse_state(state)?;
    let start = web_time::Instant::now();

    // 向き OFF の場合、すでにいずれかの向きで完成していれば 0 手を返す
    let is_already_solved = if include_orientation {
        rc == coord::RawCube::default()
    } else {
        search::is_solved_any_orientation(&rc)
    };

    if !is_already_solved && budget_ms == 0 {
        return Err("探索時間の上限に達しました。".into());
    }

    let norm_algo = match algorithm {
        "lbl" => "lbl",
        "ortega" => "ortega",
        "optimal" | "" => "optimal",
        _ => {
            return Err(format!(
                "2x2 キューブではアルゴリズム「{}」は利用できません（利用可能: lbl, ortega, optimal）。",
                algorithm
            ));
        }
    };

    let (moves, phases, algo_name, nodes) = if is_already_solved {
        (Vec::new(), Vec::new(), norm_algo.to_string(), 0)
    } else {
        // 向き OFF かつ LBL/Ortega の場合のみ、DBL コーナー（位置 6・向き 0）基準の空間回転に正規化して解く
        let target_rc = || {
            if include_orientation {
                rc
            } else {
                search::orient_fix_dbl(&rc)
            }
        };
        match norm_algo {
            "lbl" => {
                let (m, p) = lbl::solve_lbl(&target_rc())?;
                (m, p, "lbl".to_string(), 0)
            }
            "ortega" => {
                let (m, p) = ortega::solve_ortega(&target_rc())?;
                (m, p, "ortega".to_string(), 0)
            }
            _ => {
                let mut searcher = search::Search::new().with_budget(budget_ms);
                let (m, nodes) = run_optimal_search(&rc, include_orientation, &mut searcher)?;
                let p = vec![PhaseInfo {
                    name: "Optimal 最短探索 (IDA*)".to_string(),
                    start: 0,
                    end: m.len(),
                }];
                (m, p, "optimal".to_string(), nodes)
            }
        }
    };

    // ガードレール原則: Release ビルドでも無条件に解法を検証する
    verify_solution(&rc, &moves, include_orientation)?;

    let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;

    let mut current_cube = rc;
    let mut states = Vec::with_capacity(moves.len() + 1);
    states.push(state.to_owned());
    for m in &moves {
        current_cube = cube::apply(&current_cube, &[*m]);
        states.push(cube::facelets(&current_cube));
    }
    let final_state = states.last().expect("states has initial state").clone();

    let res = ResultData {
        state: final_state,
        moves: moves.iter().map(|m| cube::notation(*m)).collect(),
        states,
        elapsed_ms,
        nodes,
        algorithm: algo_name,
        phases,
    };
    crate::verifier::verify_result_data(state, include_orientation, None, &res)?;
    Ok(res)
}

/// 24文字の盤面が合法であるかを検証します。
pub fn is_valid(state: &str) -> Result<bool, String> {
    cube::parse_state(state).map(|_| true)
}

/// 24文字の盤面が完成状態であるかを判定します。
pub fn is_solved(state: &str, include_orientation: bool) -> Result<bool, String> {
    let rc = cube::parse_state(state)?;
    if include_orientation {
        Ok(rc == coord::RawCube::default())
    } else {
        Ok(search::is_solved_any_orientation(&rc))
    }
}

/// 指定した局面に回転手順を適用し、結果の局面および遷移履歴を返します。
pub fn apply_moves_core(state: &str, moves_str: &str) -> Result<ResultData, String> {
    let rc = cube::parse_state(state)?;
    let moves = cube::parse_moves(moves_str)?;

    let mut current_cube = rc;
    let mut states = Vec::with_capacity(moves.len() + 1);
    states.push(state.to_owned());
    for m in &moves {
        current_cube = cube::apply(&current_cube, &[*m]);
        states.push(cube::facelets(&current_cube));
    }
    let final_state = states.last().expect("states has initial state").clone();

    Ok(ResultData {
        state: final_state,
        moves: moves.iter().map(|m| cube::notation(*m)).collect(),
        states,
        elapsed_ms: 0.0,
        nodes: 0,
        algorithm: "apply".to_string(),
        phases: Vec::new(),
    })
}

fn run_optimal_search(
    rc: &coord::RawCube,
    include_orientation: bool,
    searcher: &mut search::Search,
) -> Result<(Vec<usize>, u64), String> {
    let m = searcher.solve(rc, include_orientation).ok_or_else(|| {
        if searcher.timed_out {
            "探索時間の上限に達しました。".to_string()
        } else {
            "解法が見つかりませんでした。".to_string()
        }
    })?;
    Ok((m, searcher.nodes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_c2x2_verify_orient_and_optimal_error_paths() {
        let sc = cube::scramble(7);
        let rc = cube::apply(&coord::RawCube::default(), &sc);
        let scrambled_state = cube::facelets(&rc);

        // verify_solution failure branch
        assert!(verify_solution(&rc, &[], true).is_err());

        // orient_fix_dbl branch via LBL / Ortega with include_orientation = false
        let res_lbl = solve(&scrambled_state, 5000, false, "lbl").expect("lbl solve failed");
        assert!(!res_lbl.moves.is_empty());

        let mut searcher_timeout = search::Search::new().with_budget(0);
        let err_to = run_optimal_search(&rc, true, &mut searcher_timeout).unwrap_err();
        assert!(err_to.contains("探索時間の上限"));

        let mut searcher_nodes = search::Search::new();
        searcher_nodes.max_nodes = 0;
        let err_none = run_optimal_search(&rc, true, &mut searcher_nodes).unwrap_err();
        assert!(err_none.contains("解法が見つかりませんでした"));
    }
}
