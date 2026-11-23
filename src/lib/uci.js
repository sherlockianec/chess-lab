// Pure helpers for reading Stockfish's UCI output and writing UCI move strings.
// Kept free of any Worker/DOM code so it's easy to reason about (and test) on its own.

/**
 * Parse one `info ...` line into the bits the UI cares about. Returns null for
 * info lines that carry no score (NNUE load messages, the `currmove` progress
 * lines Stockfish prints during long searches, ...), so callers can skip them.
 *
 * Also returns null for lines about anything but the engine's *best* line: with
 * a strength handicap (Skill Level / UCI_Elo) Stockfish quietly searches several
 * lines at once and reports each of them as `multipv 2`, `multipv 3`, ... — and
 * the last of those printed is the weakest, not the evaluation of the position.
 * Bound scores (a search window failing high/low) aren't exact either.
 *
 * Example line:
 *   "info depth 12 seldepth 20 multipv 1 score cp 38 nodes 259129 nps 540979
 *    hashfull 88 time 479 pv g1f3 b8c6 d2d4"
 */
export function parseInfoLine(line) {
  const depthMatch = line.match(/(?:^| )depth (\d+)/)
  const cpMatch = line.match(/ score cp (-?\d+)/)
  const mateMatch = line.match(/ score mate (-?\d+)/)
  const multipvMatch = line.match(/ multipv (\d+)/)
  const pvMatch = line.match(/ pv (.+)$/)
  const nodesMatch = line.match(/ nodes (\d+)/)

  if (!cpMatch && !mateMatch) return null
  if (multipvMatch && Number(multipvMatch[1]) !== 1) return null
  if (/ (?:lowerbound|upperbound)(?: |$)/.test(line)) return null

  return {
    depth: depthMatch ? Number(depthMatch[1]) : undefined,
    cp: cpMatch ? Number(cpMatch[1]) : undefined,
    mate: mateMatch ? Number(mateMatch[1]) : undefined,
    pv: pvMatch ? pvMatch[1].trim().split(/\s+/) : undefined,
    nodes: nodesMatch ? Number(nodesMatch[1]) : undefined,
  }
}

/** Parse a `bestmove e2e4 ponder e7e5` (or just `bestmove e2e4`, or `bestmove (none)`) line. */
export function parseBestmoveLine(line) {
  const tokens = line.trim().split(/\s+/)
  const bestmove = tokens[1]
  const ponderIndex = tokens.indexOf('ponder')
  return {
    bestmove: !bestmove || bestmove === '(none)' ? null : bestmove,
    ponder: ponderIndex > -1 ? tokens[ponderIndex + 1] : null,
  }
}

/** "e7e8q" -> { from: "e7", to: "e8", promotion: "q" }; "e2e4" -> { from, to }. */
export function uciMoveToObject(uciMove) {
  return {
    from: uciMove.slice(0, 2),
    to: uciMove.slice(2, 4),
    promotion: uciMove.length > 4 ? uciMove.slice(4, 5) : undefined,
  }
}

/**
 * UCI scores are always relative to the side to move. Flip the sign when it's
 * Black's turn so the rest of the app can treat the number as "positive favors
 * White", the usual convention for an evaluation bar.
 */
export function scoreToWhitePerspective(info, turn) {
  if (!info) return null
  const sign = turn === 'b' ? -1 : 1
  if (typeof info.mate === 'number') {
    // UCI reports "mate 0" when the side to move has already been checkmated --
    // the worst possible outcome for that side. Naively multiplying by `sign`
    // turns 0 into -0, which then fails a plain "> 0" direction check and reads
    // as "the other side is favored" regardless of who actually won. Handle it
    // as an explicit decisive result instead of letting that fall through.
    // `final` marks "this position already is checkmate" (as opposed to a forced
    // mate still to come) so displays can show the result instead of "M1".
    if (info.mate === 0) return { mate: turn === 'w' ? -1 : 1, final: true }
    return { mate: info.mate * sign }
  }
  if (typeof info.cp === 'number') return { cp: info.cp * sign }
  return null
}
