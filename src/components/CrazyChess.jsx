import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalStorage } from '../hooks/useLocalStorage.js'
import { getPieceIconUrl } from '../lib/pieceIcons.js'
import {
  FILES,
  MAX_SIZE,
  MIN_SIZE,
  ROLES,
  applyMove,
  describeCrazyResult,
  emptyBoard,
  findKing,
  gameStatus,
  inCheck,
  makePiece,
  moveText,
  newGame,
  resizeBoard,
  standardBoard,
  validateSetup,
} from '../lib/crazyRules.js'

const PALETTE = ['k', 'q', 'r', 'b', 'n', 'p']
const COLOR_NAME = { w: 'white', b: 'black' }
const THINK_TIME = { easy: 300, medium: 1000, hard: 3000 }

const DEFAULT_SETUP = {
  n: 8,
  board: standardBoard(8),
  turn: 'w',
  opponent: 'human', // 'human' (2 players) | 'w' / 'b' = the color the computer plays
  level: 'medium',
}

function CrazyBoard({ n, board, orientation, pieceSet, selected, dests, lastMove, checkSq, onSquare }) {
  const ranks = [...Array(n).keys()]
  const files = [...Array(n).keys()]
  if (orientation === 'white') ranks.reverse()
  else files.reverse()
  const bottomRank = ranks[n - 1]
  const leftFile = files[0]

  return (
    <div
      className="crazy-board"
      style={{ gridTemplateColumns: `repeat(${n}, 1fr)`, '--crazy-n': n }}
      role="grid"
      aria-label={`${n} by ${n} board`}
    >
      {ranks.map((r) =>
        files.map((f) => {
          const sq = r * n + f
          const p = board[sq]
          const classes = ['crazy-sq', (r + f) % 2 === 0 ? 'is-dark' : 'is-light']
          if (sq === selected) classes.push('is-selected')
          if (lastMove && (sq === lastMove.from || sq === lastMove.to)) classes.push('is-last')
          if (sq === checkSq) classes.push('is-check')
          if (dests?.has(sq)) classes.push(p ? 'is-capture' : 'is-dest')
          return (
            <button
              key={sq}
              type="button"
              className={classes.join(' ')}
              onClick={() => onSquare(sq)}
              aria-label={`${FILES[f]}${r + 1}${p ? `, ${COLOR_NAME[p.c]} ${ROLES[p.t]}` : ''}`}
            >
              {p && <img src={getPieceIconUrl(pieceSet, COLOR_NAME[p.c], ROLES[p.t])} alt="" draggable={false} />}
              {f === leftFile && <span className="crazy-coord crazy-coord--rank">{r + 1}</span>}
              {r === bottomRank && <span className="crazy-coord crazy-coord--file">{FILES[f]}</span>}
            </button>
          )
        }),
      )}
    </div>
  )
}

export default function CrazyChess({ pieceSet }) {
  const [setup, setSetup] = useLocalStorage('chess-lab:crazy:v1', DEFAULT_SETUP)
  const [phase, setPhase] = useState('setup') // 'setup' | 'playing'
  const [tool, setTool] = useState(null) // null | 'eraser' | { c, t }
  const [selected, setSelected] = useState(-1)
  const [orientation, setOrientation] = useState('white')
  const [error, setError] = useState(null)
  // The game: one entry per position, so undo just drops the last one.
  const [states, setStates] = useState([])
  const [moves, setMoves] = useState([]) // [{ move, text }]
  const [pendingPromo, setPendingPromo] = useState(null) // { from, to }
  const [resigned, setResigned] = useState(null) // 'w' | 'b' | null
  const workerRef = useRef(null)
  const requestRef = useRef(0)

  const state = states[states.length - 1]
  const history = useMemo(() => states.map((s) => s.key), [states])
  const status = useMemo(() => {
    if (!state) return null
    if (resigned) return { over: true, reason: 'resignation', winner: resigned === 'w' ? 'b' : 'w' }
    return gameStatus(state, history)
  }, [state, history, resigned])

  const computerColor = setup.opponent === 'human' ? null : setup.opponent
  const computerToMove = phase === 'playing' && !!state && !status?.over && state.turn === computerColor
  const thinking = computerToMove

  // Ask the background worker for the computer's move whenever it's its turn.
  useEffect(() => {
    if (!computerToMove) return undefined
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('../lib/crazyAi.worker.js', import.meta.url), { type: 'module' })
    }
    const worker = workerRef.current
    const id = ++requestRef.current
    let cancelled = false
    const onMessage = (event) => {
      if (cancelled || event.data.id !== id) return
      const move = event.data.move
      if (move) {
        setStates((list) => [...list, applyMove(list[list.length - 1], move)])
        setMoves((list) => [...list, { move, text: moveText(state, move), number: state.fullmove, color: state.turn }])
      }
    }
    worker.addEventListener('message', onMessage)
    worker.postMessage({ id, state, timeMs: THINK_TIME[setup.level] ?? 1000 })
    return () => {
      cancelled = true
      worker.removeEventListener('message', onMessage)
    }
  }, [computerToMove, state, setup.level])

  useEffect(
    () => () => {
      workerRef.current?.terminate()
      workerRef.current = null
    },
    [],
  )

  // --- Editor ---------------------------------------------------------------

  const updateBoard = (board) => {
    setSetup((s) => ({ ...s, board }))
    setError(null)
  }

  const handleEditorSquare = (sq) => {
    const board = setup.board.slice()
    if (tool === 'eraser') {
      board[sq] = null
      updateBoard(board)
      return
    }
    if (tool) {
      // One king per side at most: placing a new one moves the old one here.
      if (tool.t === 'k') {
        const old = findKing(board, tool.c)
        if (old >= 0) board[old] = null
      }
      const current = board[sq]
      board[sq] = current && current.c === tool.c && current.t === tool.t ? null : makePiece(tool.c, tool.t)
      updateBoard(board)
      return
    }
    // No tool armed: tap a piece, then tap where it should go.
    if (selected < 0) {
      if (board[sq]) setSelected(sq)
      return
    }
    if (selected !== sq) {
      board[sq] = board[selected]
      board[selected] = null
      updateBoard(board)
    }
    setSelected(-1)
  }

  const handleSize = (n) => {
    setSetup((s) => ({ ...s, n, board: resizeBoard(s.board, s.n, n) }))
    setSelected(-1)
    setError(null)
  }

  const handleStart = () => {
    const problem = validateSetup(setup.n, setup.board, setup.turn)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    setTool(null)
    setSelected(-1)
    setPendingPromo(null)
    setResigned(null)
    setStates([newGame(setup.n, setup.board, setup.turn)])
    setMoves([])
    setOrientation(setup.opponent === 'w' ? 'black' : 'white')
    setPhase('playing')
  }

  // --- Playing --------------------------------------------------------------

  const humanCanMove = phase === 'playing' && state && !status?.over && !computerToMove && !pendingPromo

  const dests = useMemo(() => {
    if (!humanCanMove || selected < 0 || !status?.moves) return null
    return new Set(status.moves.filter((m) => m.from === selected).map((m) => m.to))
  }, [humanCanMove, selected, status])

  const play = (move) => {
    setStates((list) => [...list, applyMove(state, move)])
    setMoves((list) => [...list, { move, text: moveText(state, move), number: state.fullmove, color: state.turn }])
    setSelected(-1)
  }

  const handlePlaySquare = (sq) => {
    if (!humanCanMove) return
    const piece = state.board[sq]
    if (selected >= 0 && dests?.has(sq)) {
      const options = status.moves.filter((m) => m.from === selected && m.to === sq)
      if (options.some((m) => m.promo)) setPendingPromo({ from: selected, to: sq })
      else play(options[0])
      return
    }
    setSelected(piece && piece.c === state.turn && sq !== selected ? sq : -1)
  }

  const handlePromo = (promo) => {
    const move = status.moves.find((m) => m.from === pendingPromo.from && m.to === pendingPromo.to && m.promo === promo)
    setPendingPromo(null)
    if (move) play(move)
  }

  const handleUndo = () => {
    // Against the computer, take back its reply too so it's your move again.
    let drop = 1
    if (computerColor && state.turn !== computerColor && states.length > 2) drop = 2
    drop = Math.min(drop, states.length - 1)
    if (drop <= 0) return
    setStates((list) => list.slice(0, list.length - drop))
    setMoves((list) => list.slice(0, list.length - drop))
    setSelected(-1)
    setPendingPromo(null)
    setResigned(null)
  }

  const handleRestart = () => {
    setStates((list) => list.slice(0, 1))
    setMoves([])
    setSelected(-1)
    setPendingPromo(null)
    setResigned(null)
  }

  const handleBackToEditor = () => {
    setPhase('setup')
    setSelected(-1)
    setPendingPromo(null)
  }

  const handleResign = () => {
    if (!state || status?.over) return
    setResigned(computerColor ? (computerColor === 'w' ? 'b' : 'w') : state.turn)
  }

  // --- Render ---------------------------------------------------------------

  const n = phase === 'playing' ? state.n : setup.n
  const board = phase === 'playing' ? state.board : setup.board
  const lastMove = phase === 'playing' ? moves[moves.length - 1]?.move : null
  const checkSq = phase === 'playing' && state && inCheck(state) ? findKing(state.board, state.turn) : -1
  const turnName = phase === 'playing' && state ? (state.turn === 'w' ? 'White' : 'Black') : null

  let banner = null
  if (phase === 'playing' && status) {
    if (status.over) banner = describeCrazyResult(status)
    else if (thinking) banner = 'Computer is thinking…'
    else banner = `${turnName} to move${checkSq >= 0 ? ' — check!' : ''}`
  }

  const kingCount = (c) => setup.board.filter((p) => p && p.c === c && p.t === 'k').length
  const pieceCount = (c) => board.filter((p) => p && p.c === c).length

  return (
    <main className={`app-main crazy-main${phase === 'setup' ? ' app-main--setup' : ''}`}>
      <div className="board-column">
        {phase === 'playing' && (
          <p className="crazy-counts">
            White: {pieceCount('w')} pieces · Black: {pieceCount('b')} pieces
          </p>
        )}
        <div className="crazy-board-wrap">
          <CrazyBoard
            n={n}
            board={board}
            orientation={orientation}
            pieceSet={pieceSet}
            selected={selected}
            dests={dests}
            lastMove={lastMove}
            checkSq={checkSq}
            onSquare={phase === 'setup' ? handleEditorSquare : handlePlaySquare}
          />
          {pendingPromo && (
            <div className="crazy-promo" role="dialog" aria-label="Promote pawn to">
              {['q', 'r', 'b', 'n'].map((t) => (
                <button key={t} type="button" className="piece-swatch" onClick={() => handlePromo(t)}>
                  <img src={getPieceIconUrl(pieceSet, COLOR_NAME[state.turn], ROLES[t])} alt={ROLES[t]} />
                </button>
              ))}
              <button type="button" className="btn btn--ghost" onClick={() => setPendingPromo(null)}>
                Cancel
              </button>
            </div>
          )}
        </div>

        {phase === 'setup' && (
          <>
            <div className="piece-palette crazy-palette">
              <div className="piece-palette__grid">
                {['w', 'b'].flatMap((c) =>
                  PALETTE.map((t) => {
                    const active = tool && tool !== 'eraser' && tool.c === c && tool.t === t
                    return (
                      <button
                        key={`${c}${t}`}
                        type="button"
                        className={`piece-swatch${active ? ' is-active' : ''}`}
                        aria-pressed={!!active}
                        title={`${COLOR_NAME[c]} ${ROLES[t]}`}
                        onClick={() => {
                          setSelected(-1)
                          setTool(active ? null : { c, t })
                        }}
                      >
                        <img src={getPieceIconUrl(pieceSet, COLOR_NAME[c], ROLES[t])} alt={`${COLOR_NAME[c]} ${ROLES[t]}`} />
                      </button>
                    )
                  }),
                )}
              </div>
              <button
                type="button"
                className={`piece-swatch piece-swatch--eraser${tool === 'eraser' ? ' is-active' : ''}`}
                aria-pressed={tool === 'eraser'}
                title="Eraser"
                onClick={() => {
                  setSelected(-1)
                  setTool(tool === 'eraser' ? null : 'eraser')
                }}
              >
                <span aria-hidden="true">⌫</span>
              </button>
            </div>
            <p className="hint-text">
              {tool === 'eraser'
                ? 'Eraser on: tap pieces to remove them.'
                : tool
                  ? `Tap squares to place a ${COLOR_NAME[tool.c]} ${ROLES[tool.t]}${tool.t === 'k' ? ' (only one per side: a new one moves the old one)' : ''}. Tap a square again to remove it.`
                  : 'Tap a palette piece, then tap squares to place as many as you like. With nothing picked, tap a piece on the board and then a square to move it.'}
            </p>
          </>
        )}

        <div className="button-row board-actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          >
            Flip board
          </button>
        </div>

        {banner && (
          <div className={`status-banner ${status?.over ? 'status-banner--result' : checkSq >= 0 ? 'status-banner--warning' : 'status-banner--info'}`} role="status">
            {banner}
          </div>
        )}
      </div>

      <aside className={`side-panel${phase === 'setup' ? ' side-panel--setup side-panel--right' : ''}`}>
        {phase === 'setup' ? (
          <>
            <section className="panel-section">
              <h2 className="panel-heading">Crazy chess</h2>
              <p className="hint-text hint-text--muted">
                Put any pieces you like on the board: 20 pawns against 2 queens, 15 knights against 15 bishops,
                anything. Pieces still move the normal way. Each side may have one king or none. A side with a king
                loses by checkmate; a side with no king loses when all its pieces are gone.
              </p>
            </section>

            <section className="panel-section">
              <h2 className="panel-heading">Board size</h2>
              <label className="crazy-size">
                <input
                  type="range"
                  min={MIN_SIZE}
                  max={MAX_SIZE}
                  step={1}
                  value={setup.n}
                  onChange={(e) => handleSize(Number(e.target.value))}
                  aria-label="Board size"
                />
                <span className="crazy-size__value">
                  {setup.n}×{setup.n}
                </span>
              </label>
              <div className="button-row" style={{ marginTop: 10 }}>
                <button type="button" className="btn btn--ghost" onClick={() => updateBoard(standardBoard(setup.n))}>
                  Standard setup
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => updateBoard(emptyBoard(setup.n))}>
                  Clear board
                </button>
              </div>
              <p className="hint-text hint-text--muted">
                Kings: White {kingCount('w') ? 'has one' : 'has none'}, Black {kingCount('b') ? 'has one' : 'has none'}.
              </p>
            </section>

            <section className="panel-section">
              <h2 className="panel-heading">Game</h2>
              <fieldset className="field-group">
                <legend>Side to move first</legend>
                <div className="segmented" role="radiogroup">
                  {['w', 'b'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={setup.turn === c}
                      className={`segmented__option${setup.turn === c ? ' is-selected' : ''}`}
                      onClick={() => setSetup((s) => ({ ...s, turn: c }))}
                    >
                      {c === 'w' ? 'White' : 'Black'}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="field-group">
                <legend>Opponent</legend>
                <div className="segmented" role="radiogroup">
                  {[
                    ['human', '2 players'],
                    ['b', 'Me as White'],
                    ['w', 'Me as Black'],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={setup.opponent === value}
                      className={`segmented__option${setup.opponent === value ? ' is-selected' : ''}`}
                      onClick={() => setSetup((s) => ({ ...s, opponent: value }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
              {setup.opponent !== 'human' && (
                <fieldset className="field-group">
                  <legend>Computer strength</legend>
                  <div className="segmented" role="radiogroup">
                    {['easy', 'medium', 'hard'].map((level) => (
                      <button
                        key={level}
                        type="button"
                        role="radio"
                        aria-checked={setup.level === level}
                        className={`segmented__option${setup.level === level ? ' is-selected' : ''}`}
                        onClick={() => setSetup((s) => ({ ...s, level }))}
                      >
                        {level[0].toUpperCase() + level.slice(1)}
                      </button>
                    ))}
                  </div>
                  <p className="hint-text hint-text--muted">
                    Stockfish can't play crazy positions, so a simpler built-in computer plays here.
                  </p>
                </fieldset>
              )}
            </section>

            {error && (
              <p className="validation-error crazy-error" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="btn btn--primary btn--large" onClick={handleStart}>
              Start crazy game
            </button>
          </>
        ) : (
          <>
            <section className="panel-section">
              <div className="button-row">
                <button type="button" className="btn btn--ghost" onClick={handleUndo} disabled={states.length < 2 || thinking}>
                  Undo
                </button>
                <button type="button" className="btn btn--ghost" onClick={handleRestart}>
                  Restart
                </button>
                <button type="button" className="btn btn--danger" onClick={handleResign} disabled={!!status?.over}>
                  Resign
                </button>
              </div>
              <div className="button-row" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn--ghost" onClick={handleBackToEditor}>
                  Back to editor
                </button>
              </div>
            </section>
            <section className="panel-section">
              <h2 className="panel-heading">Moves</h2>
              {moves.length === 0 ? (
                <p className="hint-text hint-text--muted">No moves yet.</p>
              ) : (
                <ol className="crazy-moves">
                  {moves.map((m, i) => (
                    <li key={i}>
                      {(m.color === 'w' || i === 0) && (
                        <span className="crazy-moves__no">{m.number}{m.color === 'w' ? '.' : '…'} </span>
                      )}
                      {m.text}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </aside>
    </main>
  )
}

