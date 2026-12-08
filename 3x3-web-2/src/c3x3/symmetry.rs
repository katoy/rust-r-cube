use crate::coord::{move_cube_18, RawCube};

/// 軸変換用の対称操作と手の対応表
pub(crate) struct AxisTables {
    /// S_URF3 の 0 / 1 / 2 乗
    sym: [RawCube; 3],
    /// 各対称操作の逆元
    sym_inv: [RawCube; 3],
    /// 変換後の座標系での手 m を、元の座標系での手に戻す対応表（S⁻¹·m·S）
    pub(crate) unconj_move: [[usize; 18]; 3],
    /// 元の座標系での手 m を、軸変換後の座標系での手へ写す対応表（S·m·S⁻¹）
    pub(crate) conj_move: [[usize; 18]; 3],
}

/// URF-DBL 対角軸まわりの 120° 回転 S_URF3（Kociemba の定義）を返す。
/// 共役変換 S·C·S⁻¹ により、UD 軸 → RL 軸 → FB 軸と G1 の基準軸を切り替える。
fn sym_urf3() -> RawCube {
    use crate::coord::{Corner as C, Edge as E};
    RawCube {
        cp: [
            C::UFR,
            C::DFR,
            C::DLF,
            C::UFL,
            C::UBR,
            C::DRB,
            C::DBL,
            C::ULB,
        ],
        co: [1, 2, 1, 2, 2, 1, 2, 1],
        ep: [
            E::UF,
            E::FR,
            E::DF,
            E::FL,
            E::UB,
            E::BR,
            E::DB,
            E::BL,
            E::UR,
            E::DR,
            E::DL,
            E::UL,
        ],
        eo: [1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1],
    }
}

pub(crate) fn axis_tables() -> &'static AxisTables {
    static TABLES: std::sync::OnceLock<AxisTables> = std::sync::OnceLock::new();
    TABLES.get_or_init(|| {
        let s1 = sym_urf3();
        let s2 = s1.multiply(&s1);
        let sym = [RawCube::default(), s1, s2];
        let sym_inv = [RawCube::default(), s2, s1];
        let mut unconj_move = [[0usize; 18]; 3];
        let mut conj_move = [[0usize; 18]; 3];
        for a in 0..3 {
            for (m, slot) in unconj_move[a].iter_mut().enumerate() {
                let target = sym_inv[a].multiply(move_cube_18(m)).multiply(&sym[a]);
                let orig = (0..18)
                    .find(|&k| *move_cube_18(k) == target)
                    .expect("共役変換後の手が基本手に一致しない");
                *slot = orig;
                conj_move[a][orig] = m;
            }
        }
        AxisTables {
            sym,
            sym_inv,
            unconj_move,
            conj_move,
        }
    })
}

/// キューブの逆元（C·C⁻¹ = 単位元）を返す
pub(crate) fn inverse_cube(cube: &RawCube) -> RawCube {
    let mut inv = RawCube::default();
    for i in 0..8 {
        let c = cube.cp[i] as usize;
        inv.cp[c] = RawCube::default().cp[i];
        inv.co[c] = (3 - cube.co[i]) % 3;
    }
    for i in 0..12 {
        let e = cube.ep[i] as usize;
        inv.ep[e] = RawCube::default().ep[i];
        inv.eo[e] = (2 - cube.eo[i]) % 2;
    }
    inv
}

/// キューブを指定軸の座標系へ共役変換する（S·C·S⁻¹）
pub(crate) fn conjugate_axis(cube: &RawCube, axis: usize) -> RawCube {
    let t = axis_tables();
    t.sym[axis].multiply(cube).multiply(&t.sym_inv[axis])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_inverse_cube() {
        let cube = crate::cube::apply(&RawCube::default(), &crate::cube::scramble(3));
        let inv = inverse_cube(&cube);
        assert_eq!(cube.multiply(&inv), RawCube::default());
        assert_eq!(inv.multiply(&cube), RawCube::default());
        assert_eq!(inverse_cube(&RawCube::default()), RawCube::default());
    }

    #[test]
    fn test_sym_urf3_has_order_three() {
        let s1 = sym_urf3();
        assert_ne!(s1, RawCube::default());
        assert_eq!(s1.multiply(&s1).multiply(&s1), RawCube::default());
    }

    #[test]
    fn test_unconj_move_maps_faces_to_other_axes() {
        let t = axis_tables();
        for &unconj in &t.unconj_move {
            // 対応表は 18 手の全単射で、回転量（90° / 180° / 270°）を保存する
            let mut seen = unconj;
            seen.sort_unstable();
            assert_eq!(seen.to_vec(), (0..18).collect::<Vec<_>>());
            for (m, &mapped) in unconj.iter().enumerate() {
                assert_eq!(mapped % 3, m % 3);
            }
        }
        // 軸 0 は恒等、軸 1 / 2 では U がそれぞれ別の軸の手へ移る（面 % 3 = 0: UD, 1: RL, 2: FB）
        let axis_of_u = |a: usize| t.unconj_move[a][0] / 3 % 3;
        assert_eq!(t.unconj_move[0], std::array::from_fn::<usize, 18, _>(|m| m));
        let mut axes = [axis_of_u(0), axis_of_u(1), axis_of_u(2)];
        axes.sort_unstable();
        assert_eq!(axes, [0, 1, 2]);
    }

    #[test]
    fn test_conjugated_solution_maps_back_to_original() {
        // 変換後の座標系で手順 M' を適用した結果は、元の座標系で対応手順を適用した結果の共役に一致する
        let t = axis_tables();
        let cube = crate::cube::apply(&RawCube::default(), &crate::cube::scramble(7));
        let seq = crate::cube::scramble(11);
        for (a, unconj) in t.unconj_move.iter().enumerate() {
            let mapped: Vec<usize> = seq.iter().map(|&m| unconj[m]).collect();
            assert_eq!(
                crate::cube::apply(&conjugate_axis(&cube, a), &seq),
                conjugate_axis(&crate::cube::apply(&cube, &mapped), a)
            );
        }
    }
}
