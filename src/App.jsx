import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import Board from './components/Board.jsx'
import PromotionPicker from './components/PromotionPicker.jsx'
import PiecePalette from './components/PiecePalette.jsx'
import PositionEditor from './components/PositionEditor.jsx'
import PlayerPanel from './components/PlayerPanel.jsx'
import DifficultyPanel from './components/DifficultyPanel.jsx'
import TimerPanel from './components/TimerPanel.jsx'
import GameControls from './components/GameControls.jsx'
import GameStatusBanner from './components/GameStatusBanner.jsx'
import GameOverModal from './components/GameOverModal.jsx'
import MoveHistory from './components/MoveHistory.jsx'
import EvalBar from './components/EvalBar.jsx'
import ClockDisplay from './components/ClockDisplay.jsx'
import ReviewPanel from './components/ReviewPanel.jsx'
import PgnImportPanel from './components/PgnImportPanel.jsx'
import CopyButton from './components/CopyButton.jsx'
import CapturedPiecesBar from './components/CapturedPiecesBar.jsx'
import MoveQualityMarker from './components/MoveQualityMarker.jsx'
import CrazyChess from './components/CrazyChess.jsx'
import { useChessGame } from './hooks/useChessGame.js'
import { useStockfish } from './hooks/useStockfish.js'
import { useClock } from './hooks/useClock.js'
import { useGameReview } from './hooks/useGameReview.js'
import { useLocalStorage } from './hooks/useLocalStorage.js'
import { START_FEN, buildFen, fenTurn, mergeCastlingRights, parseFen, sanitizeCastling } from './lib/fen.js'
import { validatePosition } from './lib/positionValidation.js'
import { resolveTimeControl } from './lib/timeControl.js'
import { getTier } from './lib/difficulty.js'
import { buildPgn, parsePgn } from './lib/pgn.js'
import { materialSummary } from './lib/material.js'
import { classifyMoves } from './lib/moveClassification.js'
import { describeResult, hasOnlyKing, pgnResultTag } from './lib/result.js'
import { opponentOf, toFullColor } from './lib/color.js'
import './App.css'

const DEFAULT_SETTINGS = {
  editorFen: START_FEN,
  orientation: 'white',
  playerColor: 'white', // 'white' | 'black' | 'human' | 'watch'
  engineMovesFirst: false,
  difficultyTierId: 'medium',
  movetimeMs: getTier('medium').defaultMovetimeMs,
  customDifficulty: { limitStrength: true, elo: 1500, skillLevel: 10, useDepth: false, movetimeMs: 1000, depth: 15 },
  timeControl: { mode: 'none', presetId: 'blitz5', minutes: 10, incrementSec: 0 },
  showDests: true,
  showEval: true,
  showHistory: true,
  theme: 'dark', // 'dark' | 'light'
  pieceSet: 'classic', // 'classic' | 'newfigures' | 'uzbek'
  mode: 'classic', // 'classic' | 'crazy'
}

const THEME_COLORS = { dark: '#0d1a2a', light: '#f2ead9' }

// A resignation or a flag ends the game for good; the board-decided results
// (checkmate, stalemate, the draw rules) can still be taken back to try again.
const FINAL_RESULTS = new Set(['resignation', 'timeout', 'timeout-vs-insufficient'])

const pgnDate = () => {
  const d = new Date()
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

export default function App() {
  const [settings, setSettings] = useLocalStorage('chess-lab:settings:v1', DEFAULT_SETTINGS)
  const [phase, setPhase] = useState('setup') // 'setup' | 'playing' | 'review'
  const [initialEditorFen, setInitialEditorFen] = useState(settings.editorFen)
  const [validationError, setValidationError] = useState(null)
  const [activeTool, setActiveTool] = useState(null) // null | 'eraser' | { role, color }
  const [pendingPromotion, setPendingPromotion] = useState(null) // { from, to, color }
  const [resignedBy, setResignedBy] = useState(null) // 'w' | 'b' | null
  const [gameSessionId, setGameSessionId] = useState(0)
  const [dismissedResultKey, setDismissedResultKey] = useState(null)

  const boardRef = useRef(null)
  const engine = useStockfish()
  const game = useChessGame(settings.editorFen)
  const review = useGameReview()

  const humanColorLetter = settings.playerColor === 'white' ? 'w' : settings.playerColor === 'black' ? 'b' : null

  const resolvedTimeControl = useMemo(() => resolveTimeControl(settings.timeControl), [settings.timeControl])
  const clock = useClock({
    startMs: resolvedTimeControl?.startMs ?? 0,
    incrementMs: resolvedTimeControl?.incrementMs ?? 0,
  })
  const clockOn = phase === 'playing' && !!resolvedTimeControl

  const result = useMemo(() => {
    if (resignedBy) return { over: true, reason: 'resignation', winner: opponentOf(resignedBy) }
    if (clockOn && clock.flagged) {
      const opponent = opponentOf(clock.flagged)
      // Running out of time only loses if the opponent could still, in principle,
      // checkmate; against a bare king it's a draw.
      if (hasOnlyKing(game.fen, opponent)) {
        return { over: true, reason: 'timeout-vs-insufficient', winner: null, flagged: clock.flagged }
      }
      return { over: true, reason: 'timeout', winner: opponent, flagged: clock.flagged }
    }
    return game.status
  }, [resignedBy, clockOn, clock.flagged, game.status, game.fen])

  // Theme: set on <html> too, so the page background behind/around the app (and
  // the browser's own UI color on mobile) follows it, not just the app container.
  useEffect(() => {
    const root = document.documentElement
    root.style.colorScheme = settings.theme
    root.dataset.theme = settings.theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[settings.theme] ?? THEME_COLORS.dark)
  }, [settings.theme])

  // The clock follows the game: it runs for whoever is to move (also right after
  // an undo/redo or a fresh start) and stops the moment the game is over or the
  // game is left for the editor/review.
  const { stop: stopClock, switchTo: switchClockTo } = clock
  useEffect(() => {
    if (!clockOn || result.over) stopClock()
    else switchClockTo(game.turn)
  }, [clockOn, result.over, game.turn, gameSessionId, stopClock, switchClockTo])

  // The moment the game ends (checkmate, draw, resignation, or flag), cancel any
  // engine search still running.
  useEffect(() => {
    if (result.over) engine.stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.over])

  // Pass-and-play (2 Players): the device lies flat between two people, so the
  // board itself never turns. Instead, all pieces rotate 180 degrees in place
  // whenever it is Black's turn, so Black -- sitting on the far side -- sees
  // them upright, and back again for White. See `.pieces-facing-black` in
  // board-theme.css.
  const piecesTurnable = phase === 'playing' && settings.playerColor === 'human' && !result.over
  const piecesFacingBlack = piecesTurnable && game.turn === 'b'

  const applyMove = useCallback(
    (move, moverLetter) => {
      const played = game.makeMove(move)
      if (played && resolvedTimeControl) clock.onMoveMade(moverLetter)
      return played
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game.makeMove, resolvedTimeControl, clock.onMoveMade],
  )

  // Drive the engine: whenever it's the engine's move, ask for one; whenever it's
  // the human's move and the eval toggle is on, run a background analysis instead.
  // gameSessionId is a dependency so Restart always re-asks, even when the
  // position (and so game.fen) didn't change.
  useEffect(() => {
    if (phase !== 'playing' || result.over || pendingPromotion || engine.status !== 'ready') return undefined

    const isFirstMoveOverride =
      game.plyCount === 0 &&
      settings.engineMovesFirst &&
      settings.playerColor !== 'watch' &&
      game.turn === humanColorLetter
    // humanColorLetter is null in human-vs-human mode, so "game.turn !==
    // humanColorLetter" alone would always be true there -- explicitly rule
    // that mode out rather than let a null comparison accidentally hand both
    // sides to the engine.
    const isEngineTurn =
      settings.playerColor === 'watch' ||
      (settings.playerColor !== 'human' && game.turn !== humanColorLetter) ||
      isFirstMoveOverride

    if (!isEngineTurn) {
      if (settings.showEval) engine.analyze(game.fen, game.turn)
      return undefined
    }

    let cancelled = false
    const mover = game.turn
    ;(async () => {
      const legalMoves = game.chess.moves({ verbose: true })
      const move = await engine.requestMove(game.fen, game.turn, {
        tierId: settings.difficultyTierId,
        movetimeMs: settings.movetimeMs,
        custom: settings.customDifficulty,
        legalMoves,
      })
      if (cancelled || !move) return
      applyMove(move, mover)
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    phase,
    game.fen,
    gameSessionId,
    result.over,
    pendingPromotion,
    engine.status,
    settings.playerColor,
    settings.engineMovesFirst,
    settings.showEval,
  ])

  // Game review: walk every position in the loaded game once, sequentially, and
  // record each one's evaluation as it comes back. Re-running this effect is
  // gated on the *array itself* changing (only true when review.load() is
  // called), so it runs exactly once per loaded game, not once per navigation.
  useEffect(() => {
    if (phase !== 'review' || !review.active || engine.status !== 'ready') return undefined
    let cancelled = false
    ;(async () => {
      for (let i = 0; i < review.positions.length; i++) {
        if (cancelled) return
        const posFen = review.positions[i].fen
        const ev = await engine.evaluatePosition(posFen, fenTurn(posFen), 400)
        if (cancelled) return
        review.recordEval(i, ev)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, review.active, review.positions, engine.status])

  const reviewAnalyzing = review.active && Object.keys(review.evals).length < (review.positions?.length ?? 0)

  // --- Position editor handlers ---------------------------------------------

  const handleEditorFenChange = (fen) => {
    setSettings((s) => ({ ...s, editorFen: sanitizeCastling(fen) }))
    setValidationError(null)
  }

  const handleEditorBoardChange = (placement) => {
    const parsed = parseFen(settings.editorFen)
    const castling = mergeCastlingRights(parsed.castling, parsed.placement, placement)
    handleEditorFenChange(buildFen({ ...parsed, placement, castling }))
  }

  const handleEraserToggle = () => setActiveTool((t) => (t === 'eraser' ? null : 'eraser'))

  const handleEditorSquareSelect = (key) => {
    if (!boardRef.current || !activeTool) return
    if (activeTool === 'eraser') {
      boardRef.current.setPieces(new Map([[key, undefined]]))
    } else {
      boardRef.current.setPieces(new Map([[key, { role: activeTool.role, color: activeTool.color }]]))
    }
    const placement = boardRef.current.getFen()
    if (placement) handleEditorBoardChange(placement)
  }

  // `force` lets a dragged-in piece replace whatever is already on the target
  // square, the way a board editor is expected to behave.
  const handlePaletteDragStart = (piece, event) => boardRef.current?.dragNewPiece(piece, event, true)

  const handleResetEditor = () => handleEditorFenChange(initialEditorFen)

  const handleFlipBoard = () => setSettings((s) => ({ ...s, orientation: s.orientation === 'white' ? 'black' : 'white' }))

  const handleImportPgn = (text) => {
    const parsed = parsePgn(text)
    if (parsed.ok) {
      review.load(parsed.positions, parsed.headers)
      setPhase('review')
    }
    return parsed
  }

  // --- Play handlers ----------------------------------------------------------

  const needsPromotion = (from, to) =>
    game.chess.moves({ square: from, verbose: true }).some((m) => m.to === to && m.promotion)

  const handleBoardMove = (orig, dest) => {
    if (needsPromotion(orig, dest)) {
      setPendingPromotion({ from: orig, to: dest, color: game.turn })
      return
    }
    // Chessground has already moved the piece on screen; put it back if the
    // game didn't accept the move after all.
    if (!applyMove({ from: orig, to: dest }, game.turn)) boardRef.current?.forceSync(game.fen)
  }

  const handlePromotionPick = (role) => {
    if (!pendingPromotion) return
    const played = applyMove(
      { from: pendingPromotion.from, to: pendingPromotion.to, promotion: role },
      pendingPromotion.color,
    )
    if (!played) boardRef.current?.forceSync(game.fen)
    setPendingPromotion(null)
  }

  const handlePromotionCancel = useCallback(() => {
    setPendingPromotion(null)
    boardRef.current?.forceSync(game.fen)
  }, [game.fen])

  const beginSession = (fen) => {
    boardRef.current?.cancelPremove()
    setActiveTool(null)
    setPendingPromotion(null)
    setResignedBy(null)
    game.resetTo(fen)
    engine.newGame()
    clock.reset()
    setGameSessionId((n) => n + 1)
  }

  const handleStartGame = () => {
    const validation = validatePosition(settings.editorFen)
    if (!validation.ok) {
      setValidationError(validation.error)
      return
    }
    setValidationError(null)
    beginSession(validation.fen)
    setSettings((s) => ({
      ...s,
      editorFen: validation.fen,
      // 2 Players keeps White at the bottom: the board never turns, only the pieces do.
      orientation: s.playerColor === 'black' ? 'black' : 'white',
    }))
    setPhase('playing')
  }

  const handleUndo = () => {
    boardRef.current?.cancelPremove()
    engine.stop()
    // Only skip back an extra ply to get past the engine's reply when there's
    // actually an engine involved -- in human-vs-human play every ply was
    // someone's own decision, so a plain single-move undo is what "undo" means.
    const takingBackOwnReply =
      settings.playerColor !== 'watch' && settings.playerColor !== 'human' && game.turn === humanColorLetter
    game.undo(takingBackOwnReply ? 2 : 1)
  }

  const handleRedo = () => {
    boardRef.current?.cancelPremove()
    engine.stop()
    game.redo()
  }

  const handleRestart = () => beginSession(game.startFen)

  const handleResign = () => {
    if (settings.playerColor === 'watch' || result.over) return
    setResignedBy(humanColorLetter ?? game.turn)
  }

  const handleReturnToEditor = () => {
    engine.stop()
    review.clear()
    setPendingPromotion(null)
    setActiveTool(null)
    setResignedBy(null)
    // Mid-game, carry the current position over to edit and continue from. Once
    // the game is over, go back to the position it started from instead -- a
    // checkmated or stalemated final position is no use as a new start.
    const fen = result.over ? game.startFen : game.fen
    setInitialEditorFen(fen)
    setSettings((s) => ({ ...s, editorFen: fen }))
    setPhase('setup')
  }

  const pgnHeadersForCurrentGame = () => {
    const tier = settings.difficultyTierId === 'custom' ? 'Custom' : getTier(settings.difficultyTierId).label
    const engineLabel = `Stockfish (${tier})`
    const base = { Event: 'Chess Lab game', Site: 'Chess Lab', Date: pgnDate() }
    if (settings.playerColor === 'human') {
      return { ...base, White: 'White', Black: 'Black', Result: pgnResultTag(result) }
    }
    const humanLabel = 'Human'
    return {
      ...base,
      White: settings.playerColor === 'white' ? humanLabel : engineLabel,
      Black: settings.playerColor === 'black' ? humanLabel : engineLabel,
      Result: pgnResultTag(result),
    }
  }

  const handleAnalyzeCurrentGame = () => {
    review.load(game.moveRecords, pgnHeadersForCurrentGame())
    setPhase('review')
  }

  // Switching to Crazy chess drops any classic game or review in progress and
  // stops the engine, so nothing keeps thinking or ticking out of sight.
  const handleLeaveForCrazy = () => {
    engine.stop()
    review.clear()
    setPendingPromotion(null)
    setActiveTool(null)
    setResignedBy(null)
    if (phase === 'playing') {
      const fen = result.over ? game.startFen : game.fen
      setInitialEditorFen(fen)
      setSettings((s) => ({ ...s, editorFen: fen }))
    }
    setPhase('setup')
  }

  const handleExitReview = () => {
    review.clear()
    setPhase('setup')
  }

  // --- Board props --------------------------------------------------------

  const isHumanTurnNow =
    phase === 'playing' &&
    !result.over &&
    !pendingPromotion &&
    settings.playerColor !== 'watch' &&
    // In human-vs-human mode every turn is a human's turn, regardless of
    // color -- humanColorLetter is null there, so it can't be compared
    // against game.turn the way the single-human modes are.
    (settings.playerColor === 'human' || game.turn === humanColorLetter) &&
    !engine.thinking

  const dests = useMemo(() => {
    const map = new Map()
    if (!isHumanTurnNow) return map
    game.chess.moves({ verbose: true }).forEach((m) => {
      const list = map.get(m.from) ?? []
      list.push(m.to)
      map.set(m.from, list)
    })
    return map
  }, [isHumanTurnNow, game.chess])

  // In the editor, an armed palette piece (or the eraser) turns taps into
  // placements, so board pieces stop being draggable/selectable meanwhile --
  // otherwise tapping an occupied square also selected that piece, and the next
  // tap moved it instead of placing a new one.
  const movableColor =
    phase === 'setup'
      ? activeTool
        ? undefined
        : 'both'
      : settings.playerColor === 'human'
        ? 'both'
        : settings.playerColor === 'watch'
          ? undefined
          : toFullColor(humanColorLetter)

  const reviewPosition = phase === 'review' && review.active ? review.positions[review.index] : null
  const reviewChess = useMemo(() => (reviewPosition ? new Chess(reviewPosition.fen) : null), [reviewPosition])

  const boardFen = phase === 'setup' ? settings.editorFen : phase === 'review' ? reviewPosition?.fen ?? START_FEN : game.fen
  const boardTurnLetter =
    phase === 'setup' ? parseFen(settings.editorFen).turn : phase === 'review' ? reviewChess?.turn() ?? 'w' : game.turn
  // Includes a checkmated king, which stays highlighted once the game is over.
  const inCheck = phase === 'playing' ? game.chess.isCheck() : phase === 'review' ? !!reviewChess?.isCheck() : false

  // Memoized so the board isn't re-synced (and drawn arrows wiped) on renders
  // where the last move didn't actually change.
  const boardLastMove = useMemo(() => {
    if (phase === 'playing') return game.lastMove ? [game.lastMove.from, game.lastMove.to] : undefined
    if (phase === 'review' && reviewPosition?.from) return [reviewPosition.from, reviewPosition.to]
    return undefined
  }, [phase, game.lastMove, reviewPosition])

  // Lifted up (rather than computed inside ReviewPanel) so the on-board marker
  // below can use the same result without a second pass over the same data.
  const classifications = useMemo(
    () => (phase === 'review' && review.active ? classifyMoves(review.positions, review.evals) : {}),
    [phase, review.active, review.positions, review.evals],
  )
  const currentMoveQuality = phase === 'review' ? classifications[review.index] : null

  const material = useMemo(() => {
    if (phase === 'setup') return null
    return materialSummary(boardFen.split(' ')[0])
  }, [phase, boardFen])

  const evalBarValue = phase === 'review' ? review.evals[review.index] : engine.evaluation

  const bannerInfo = result.over
    ? { message: describeResult(result).sentence, tone: 'result' }
    : inCheck
      ? { message: 'Check!', tone: 'warning' }
      : engine.thinking
        ? { message: 'Stockfish is thinking…', tone: 'info' }
        : { message: null, tone: 'info' }

  const resultKey = phase === 'playing' && result.over ? `${gameSessionId}|${game.fen}|${result.reason}` : null
  const handleCloseModal = useCallback(() => setDismissedResultKey(resultKey), [resultKey])

  const undoLocked = result.over && FINAL_RESULTS.has(result.reason)
  const premovable =
    phase === 'playing' && !result.over && (settings.playerColor === 'white' || settings.playerColor === 'black')

  return (
    <div className={`app-shell piece-set-${settings.pieceSet}`} data-theme={settings.theme}>
      <header className="app-header">
        <div className="app-header__spacer" aria-hidden="true" />
        <h1 className="wordmark">Chess Lab</h1>
        <button
          type="button"
          className="theme-toggle"
          onClick={() => setSettings((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))}
          aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
          title={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {settings.theme === 'dark' ? '☀' : '🌙'}
        </button>
      </header>

      <nav className="mode-switch" aria-label="Game mode">
        <div className="segmented" role="radiogroup" aria-label="Game mode">
          {[
            ['classic', 'Classic chess'],
            ['crazy', 'Crazy chess'],
          ].map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={settings.mode === mode}
              className={`segmented__option${settings.mode === mode ? ' is-selected' : ''}`}
              onClick={() => {
                if (mode === settings.mode) return
                if (mode === 'crazy') handleLeaveForCrazy()
                setSettings((s) => ({ ...s, mode }))
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {settings.mode === 'crazy' ? (
        <CrazyChess pieceSet={settings.pieceSet} />
      ) : (
      <>
      <main className={`app-main${phase === 'setup' ? ' app-main--setup' : ''}`}>
        <div className="board-column">
          <CapturedPiecesBar
            material={material}
            orientation={settings.orientation}
            pieceSet={settings.pieceSet}
            visible={phase !== 'setup'}
            position="top"
          />

          <ClockDisplay clock={clock.clock} orientation={settings.orientation} visible={clockOn} />

          <div className="board-area">
            <EvalBar evaluation={evalBarValue} visible={(phase === 'playing' && settings.showEval) || phase === 'review'} />
            <div className={`board-frame${piecesTurnable ? ' pieces-turnable' : ''}${piecesFacingBlack ? ' pieces-facing-black' : ''}`}>
              <Board
                ref={boardRef}
                fen={boardFen}
                orientation={settings.orientation}
                turnColor={toFullColor(boardTurnLetter)}
                check={inCheck ? toFullColor(boardTurnLetter) : false}
                lastMove={boardLastMove}
                free={phase === 'setup'}
                movableColor={movableColor}
                dests={phase === 'playing' ? dests : undefined}
                viewOnly={phase === 'review' || (phase === 'playing' && (settings.playerColor === 'watch' || result.over))}
                showDests={settings.showDests}
                premovable={premovable}
                deleteOnDropOff={phase === 'setup'}
                onMove={phase === 'playing' ? handleBoardMove : undefined}
                onSelect={phase === 'setup' ? handleEditorSquareSelect : undefined}
                onChange={phase === 'setup' ? handleEditorBoardChange : undefined}
              />
              {phase === 'review' && reviewPosition?.to && (
                <MoveQualityMarker
                  square={reviewPosition.to}
                  orientation={settings.orientation}
                  classification={currentMoveQuality}
                />
              )}
              {pendingPromotion && (
                <PromotionPicker
                  color={pendingPromotion.color}
                  pieceSet={settings.pieceSet}
                  facingBlack={piecesFacingBlack}
                  onPick={handlePromotionPick}
                  onCancel={handlePromotionCancel}
                />
              )}
            </div>
          </div>

          <CapturedPiecesBar
            material={material}
            orientation={settings.orientation}
            pieceSet={settings.pieceSet}
            visible={phase !== 'setup'}
            position="bottom"
          />

          {phase === 'setup' && (
            <>
              <PiecePalette
                pieceSet={settings.pieceSet}
                activeTool={activeTool}
                onSelectTool={setActiveTool}
                onEraserToggle={handleEraserToggle}
                onDragStart={handlePaletteDragStart}
              />
              <p className="hint-text">
                {activeTool
                  ? activeTool === 'eraser'
                    ? 'Eraser on: tap pieces to remove them. Tap the eraser again to go back to moving pieces.'
                    : `Tap squares to place a ${activeTool.color} ${activeTool.role}. Tap it again in the palette to go back to moving pieces.`
                  : 'Drag pieces around, drag one in from the palette, or tap a palette piece and then tap squares to place it.'}
              </p>
            </>
          )}

          <div className="button-row board-actions">
            <button type="button" className="btn btn--ghost" onClick={handleFlipBoard}>
              Flip board
            </button>
          </div>

          {phase !== 'review' && <GameStatusBanner message={bannerInfo.message} tone={bannerInfo.tone} thinking={engine.thinking} />}

          {engine.status === 'error' && (
            <div className="engine-error" role="alert">
              <p>
                {engine.errorMessage || 'The chess engine failed to load.'} If it keeps happening, try reloading the
                page — your browser may not support WebAssembly.
              </p>
              <button type="button" className="btn btn--ghost" onClick={engine.restart}>
                Restart engine
              </button>
            </div>
          )}
        </div>

        {phase === 'setup' && (
          <aside className="side-panel side-panel--setup side-panel--left" aria-label="Position setup">
            <PositionEditor
              fen={settings.editorFen}
              onChange={handleEditorFenChange}
              onResetToInitial={handleResetEditor}
              validationError={validationError}
            />
          </aside>
        )}

        <aside className={`side-panel${phase === 'setup' ? ' side-panel--setup side-panel--right' : ''}`} aria-label={phase === 'setup' ? 'Game setup' : undefined}>
          {phase === 'setup' && (
            <>
              <div className="panel-columns">
                <PlayerPanel
                  playerColor={settings.playerColor}
                  onChange={(playerColor) => setSettings((s) => ({ ...s, playerColor }))}
                  engineMovesFirst={settings.engineMovesFirst}
                  onEngineMovesFirstChange={(v) => setSettings((s) => ({ ...s, engineMovesFirst: v }))}
                  sideToMove={parseFen(settings.editorFen).turn}
                />
                <TimerPanel
                  timeControl={settings.timeControl}
                  onChange={(timeControl) => setSettings((s) => ({ ...s, timeControl }))}
                />
              </div>
              {settings.playerColor !== 'human' && (
                <DifficultyPanel
                  tierId={settings.difficultyTierId}
                  onTierChange={(id) =>
                    setSettings((s) => ({
                      ...s,
                      difficultyTierId: id,
                      movetimeMs: id === 'custom' ? s.movetimeMs : getTier(id).defaultMovetimeMs,
                    }))
                  }
                  movetimeMs={settings.movetimeMs}
                  onMovetimeChange={(ms) => setSettings((s) => ({ ...s, movetimeMs: ms }))}
                  custom={settings.customDifficulty}
                  onCustomChange={(custom) => setSettings((s) => ({ ...s, customDifficulty: custom }))}
                />
              )}
              <PgnImportPanel onImport={handleImportPgn} />
              <section className="panel-section" aria-label="Appearance">
                <h2 className="panel-heading">Appearance</h2>
                <fieldset className="field-group">
                  <legend>Piece set</legend>
                  <div className="segmented" role="radiogroup" aria-label="Piece set">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={settings.pieceSet === 'classic'}
                      className={`segmented__option${settings.pieceSet === 'classic' ? ' is-selected' : ''}`}
                      onClick={() => setSettings((s) => ({ ...s, pieceSet: 'classic' }))}
                    >
                      Classic
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={settings.pieceSet === 'newfigures'}
                      className={`segmented__option${settings.pieceSet === 'newfigures' ? ' is-selected' : ''}`}
                      onClick={() => setSettings((s) => ({ ...s, pieceSet: 'newfigures' }))}
                    >
                      New Figures
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={settings.pieceSet === 'uzbek'}
                      className={`segmented__option${settings.pieceSet === 'uzbek' ? ' is-selected' : ''}`}
                      onClick={() => setSettings((s) => ({ ...s, pieceSet: 'uzbek' }))}
                    >
                      Uzbek Lab
                    </button>
                  </div>
                  <p className="hint-text hint-text--muted">{{
                      classic: 'The familiar black-and-white pieces.',
                      newfigures: 'A redrawn minimalist set with domed king, star finials and a fortress-tower rook.',
                      uzbek: 'Classic shapes woven from Uzbek adras (White) and atlas (Black) silk patterns.',
                    }[settings.pieceSet] ?? ''}</p>
                </fieldset>
              </section>
              <button type="button" className="btn btn--primary btn--large" onClick={handleStartGame}>
                Start game
              </button>
            </>
          )}

          {phase === 'playing' && (
            <>
              <GameControls
                canUndo={game.canUndo && !undoLocked}
                onUndo={handleUndo}
                canRedo={game.canRedo && !undoLocked}
                onRedo={handleRedo}
                onRestart={handleRestart}
                onResign={handleResign}
                canResign={settings.playerColor !== 'watch'}
                onReturnToEditor={handleReturnToEditor}
                gameOver={result.over}
                showDests={settings.showDests}
                onToggleShowDests={(v) => setSettings((s) => ({ ...s, showDests: v }))}
                showEval={settings.showEval}
                onToggleShowEval={(v) => setSettings((s) => ({ ...s, showEval: v }))}
                showHistory={settings.showHistory}
                onToggleShowHistory={(v) => setSettings((s) => ({ ...s, showHistory: v }))}
              />
              <MoveHistory history={game.history} startFen={game.startFen} visible={settings.showHistory} />
              <section className="panel-section">
                <h2 className="panel-heading">Current FEN</h2>
                <textarea
                  readOnly
                  rows={2}
                  value={game.fen}
                  className="fen-input"
                  onFocus={(e) => e.target.select()}
                  aria-label="Current position FEN"
                />
                <div className="button-row" style={{ marginTop: 8 }}>
                  <CopyButton
                    label="Copy PGN"
                    getText={() => buildPgn(game.startFen, game.history, pgnHeadersForCurrentGame())}
                  />
                  {result.over && (
                    <button type="button" className="btn btn--ghost" onClick={handleAnalyzeCurrentGame}>
                      Analyze game
                    </button>
                  )}
                </div>
              </section>
            </>
          )}

          {phase === 'review' && review.active && (
            <ReviewPanel
              positions={review.positions}
              index={review.index}
              evals={review.evals}
              classifications={classifications}
              headers={review.headers}
              analyzing={reviewAnalyzing}
              onGoTo={review.goTo}
              onPrev={review.prev}
              onNext={review.next}
              onExit={handleExitReview}
              onExportPgn={() =>
                buildPgn(
                  review.positions[0].fen,
                  review.positions.slice(1).map((p) => p.san),
                  review.headers || {},
                )
              }
            />
          )}
        </aside>
      </main>

      <GameOverModal
        open={resultKey !== null && dismissedResultKey !== resultKey}
        result={result}
        onClose={handleCloseModal}
        onNewGame={handleRestart}
        onAnalyze={handleAnalyzeCurrentGame}
        onMainMenu={handleReturnToEditor}
      />
      </>
      )}
    </div>
  )
}
