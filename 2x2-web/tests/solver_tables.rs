use rubiks_cube_2x2::solver::coord::RawCube;
use rubiks_cube_2x2::solver::tables::{PruningTable, UrfPruningTable};

#[test]
fn test_tables_extra_coverage() {
    let pt = PruningTable::get();
    let urf = UrfPruningTable::get();
    let solved = RawCube::default();
    assert_eq!(pt.heuristic(&solved), 0);
    assert_eq!(urf.heuristic(&solved), 0);
}
