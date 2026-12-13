import { chooseMove } from './crazyAi.js'

self.onmessage = (event) => {
  const { id, state, timeMs } = event.data
  const move = chooseMove(state, { timeMs })
  self.postMessage({ id, move })
}
