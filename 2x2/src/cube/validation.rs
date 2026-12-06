use super::{Color, Cube};
use crate::error::{CubeError, Result};

/// 色配列の妥当性をチェックします。
///
/// 各色が正確に4つずつ存在するかを確認します。
pub fn validate_colors(colors: &[Color; crate::cube::NUM_STICKERS]) -> Result<()> {
    let mut counts = [0usize; 7]; // Color Enum の数に合わせて7 (Grayを含む)
    for &color in colors {
        let idx = color as usize;
        counts[idx] += 1;
    }

    // 各色が4つずつあるかチェック
    let expected_colors = [
        Color::White,
        Color::Yellow,
        Color::Green,
        Color::Blue,
        Color::Red,
        Color::Orange,
    ];

    for &color in &expected_colors {
        let count = counts[color as usize];
        if count != crate::cube::STICKERS_PER_FACE {
            if count == 0 {
                return Err(CubeError::ColorNotFound(format!("{color:?}")));
            } else {
                return Err(CubeError::InvalidColors(format!(
                    "{color:?}の数が{count}個です（{}個である必要があります）",
                    crate::cube::STICKERS_PER_FACE
                )));
            }
        }
    }

    Ok(())
}

/// キューブの状態が有効かどうかを判定
///
/// 2x2ルービックキューブとして物理的に可能な配置かどうかをチェックします。
/// - 各色が4つずつあるか
/// - 各コーナーの配色・巡回順（カイラリティ）・重複が妥当か
/// - コーナーの向きパリティが正しいか（向きの合計が3の倍数）
pub fn is_valid_state(cube: &Cube) -> Result<()> {
    // まず色数のチェック
    let mut colors_array = [Color::White; crate::cube::NUM_STICKERS];
    for (i, color) in colors_array.iter_mut().enumerate() {
        *color = cube.stickers[i].color;
    }
    validate_colors(&colors_array)?;

    // コーナーの位置パリティと向きパリティをチェック
    check_corner_parity(cube)?;

    Ok(())
}

/// コーナーの構成ステッカーのインデックス定義 (PrimaryFace(U/D) -> CW1 -> CW2)
pub const CORNER_STICKERS: [[usize; 3]; 8] = [
    [2, 16, 9],  // UFL: U2, F0, L1
    [3, 12, 17], // UFR: U3, R0, F1
    [1, 20, 13], // UBR: U1, B0, R1
    [0, 8, 21],  // UBL: U0, L0, B1
    [4, 11, 18], // DFL: D0, L3, F2
    [5, 19, 14], // DFR: D1, F3, R2
    [7, 15, 22], // DBR: D3, R3, B2
    [6, 23, 10], // DBL: D2, B3, L2
];

/// 対面色かどうかを判定
fn is_opposite(c1: Color, c2: Color) -> bool {
    matches!(
        (c1, c2),
        (Color::White, Color::Yellow)
            | (Color::Yellow, Color::White)
            | (Color::Red, Color::Orange)
            | (Color::Orange, Color::Red)
            | (Color::Green, Color::Blue)
            | (Color::Blue, Color::Green)
    )
}

/// 標準8コーナーピースの時計回り配色定義 (PrimaryFace(U/D) -> CW1 -> CW2)
const VALID_CORNER_COLORS: [[Color; 3]; 8] = [
    [Color::White, Color::Red, Color::Green],     // 0: UFL
    [Color::White, Color::Blue, Color::Red],      // 1: UFR
    [Color::White, Color::Orange, Color::Blue],   // 2: UBR
    [Color::White, Color::Green, Color::Orange],  // 3: UBL
    [Color::Yellow, Color::Green, Color::Red],    // 4: DFL
    [Color::Yellow, Color::Red, Color::Blue],     // 5: DFR
    [Color::Yellow, Color::Blue, Color::Orange],  // 6: DBR
    [Color::Yellow, Color::Orange, Color::Green], // 7: DBL
];

/// コーナーのパリティとカイラリティ（時計回り配色順）をチェック
pub fn check_corner_parity(cube: &Cube) -> Result<()> {
    let mut seen = [false; 8];
    let mut total_twist = 0usize;

    for sticker_indices in &CORNER_STICKERS {
        let colors = [
            cube.stickers[sticker_indices[0]].color,
            cube.stickers[sticker_indices[1]].color,
            cube.stickers[sticker_indices[2]].color,
        ];

        // 同じ色が2つ以上ないか
        if colors[0] == colors[1] || colors[1] == colors[2] || colors[0] == colors[2] {
            return Err(CubeError::InvalidState(
                "コーナーに同じ色が複数含まれています。".to_string(),
            ));
        }

        // 対面色が同じコーナーに含まれていないか
        if is_opposite(colors[0], colors[1])
            || is_opposite(colors[1], colors[2])
            || is_opposite(colors[0], colors[2])
        {
            return Err(CubeError::InvalidState(
                "コーナーに存在しえない色の組み合わせ（対面色）が含まれています。".to_string(),
            ));
        }

        // 標準8コーナーのいずれかと時計回り巡回順（カイラリティ含む）で一致するか検証
        let mut matched: Option<(usize, usize)> = None;
        'piece_search: for (piece_idx, valid) in VALID_CORNER_COLORS.iter().enumerate() {
            for ori in 0..3 {
                if (0..3).all(|n| colors[(n + ori) % 3] == valid[n]) {
                    matched = Some((piece_idx, ori));
                    break 'piece_search;
                }
            }
        }

        let Some((piece_idx, twist)) = matched else {
            return Err(CubeError::InvalidState(
                "不正な色のコーナーです（鏡像または存在しない配色）。".to_string(),
            ));
        };

        if seen[piece_idx] {
            return Err(CubeError::InvalidState(
                "重複するコーナーピースが存在します。".to_string(),
            ));
        }
        seen[piece_idx] = true;
        total_twist += twist;
    }

    if !total_twist.is_multiple_of(3) {
        return Err(CubeError::InvalidState(
            "コーナーの向きが無効です（捻じれパリティエラー）。\n一つ以上のコーナーが物理的に回転してしまっている可能性があります。".to_string(),
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_check_corner_parity_duplicate_valid_corner() {
        let mut cube = Cube::new();
        // UFL (slot 0: [2, 16, 9]) の配色を UFR (slot 1: [3, 12, 17]) に時計回り順でコピー
        let c0 = cube.stickers[CORNER_STICKERS[0][0]].color;
        let c1 = cube.stickers[CORNER_STICKERS[0][1]].color;
        let c2 = cube.stickers[CORNER_STICKERS[0][2]].color;
        cube.stickers[CORNER_STICKERS[1][0]].color = c0;
        cube.stickers[CORNER_STICKERS[1][1]].color = c1;
        cube.stickers[CORNER_STICKERS[1][2]].color = c2;

        let err = check_corner_parity(&cube).unwrap_err();
        assert!(err.to_string().contains("重複するコーナーピース"));
    }
}
