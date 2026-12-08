pub mod cfop;
#[allow(clippy::upper_case_acronyms)]
pub mod coord;
pub mod cube;
pub mod korf;
pub mod search;
pub mod supercube;
pub(crate) mod symmetry;
pub mod tables;
pub mod thistlethwaite;

/// 群論的冗長手の判定（直前と同じ面、および逆順の対面手 U←D, R←L, F←B を枝刈りする）
#[inline(always)]
pub(crate) fn redundant(face: usize, last: usize) -> bool {
    face == last || ((3..6).contains(&last) && face + 3 == last)
}

#[cfg(test)]
mod tests {
    use super::redundant;

    #[test]
    fn test_redundant() {
        assert!(redundant(0, 0));
        assert!(redundant(0, 3));
        assert!(redundant(1, 4));
        assert!(redundant(2, 5));
        assert!(!redundant(0, 1));
        assert!(!redundant(3, 0));
    }
}
