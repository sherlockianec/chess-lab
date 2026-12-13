import { chooseMove, search } from './crazyAi.js'

// Two kinds of request: 'move' (the computer's turn) and 'analyze' (an
// evaluation for the eval bar while a person is thinking).
self.onmessage = (event) => {
  const { id, kind, state, timeMs, level } = event.data
  if (kind === 'analyze') {
    const { score, mate } = search(state, { timeMs, maxDepth: 30 })
    self.postMessage({ id, score, mate })
    return
  }
  self.postMessage({ id, ...chooseMove(state, { timeMs, level }) })
}
