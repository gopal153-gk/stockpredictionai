// RealtimeClient - resilient WebSocket wrapper with exponential backoff
// reconnect, typed-message dispatch and connection-state callbacks.

import { wsUrl } from './util.js'

export class RealtimeClient {
  constructor() {
    this.ws = null
    this.connected = false
    this.handlers = new Map()
    this.stateHandlers = []
    this._retries = 0
    this._closed = false
    this._queue = []
  }

  connect() {
    this._closed = false
    this._open()
  }

  _open() {
    const url = wsUrl()
    let ws
    try {
      ws = new WebSocket(url)
    } catch {
      return this._scheduleReconnect()
    }
    this.ws = ws

    ws.onopen = () => {
      this.connected = true
      this._retries = 0
      this._emitState(true)
      for (const msg of this._queue.splice(0)) this.send(msg)
    }
    ws.onmessage = (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      this._dispatch(msg)
    }
    ws.onclose = () => {
      this.connected = false
      this.ws = null
      this._emitState(false)
      if (!this._closed) this._scheduleReconnect()
    }
    ws.onerror = () => {
      try { ws.close() } catch { /* noop */ }
    }
  }

  _scheduleReconnect() {
    const delay = Math.min(15000, 500 * 2 ** this._retries)
    this._retries++
    setTimeout(() => { if (!this._closed && !this.connected) this._open() }, delay)
  }

  close() {
    this._closed = true
    if (this.ws) { try { this.ws.close() } catch { /* noop */ } }
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, [])
    this.handlers.get(type).push(fn)
    return this
  }

  onState(fn) {
    this.stateHandlers.push(fn)
    return this
  }

  send(msg) {
    if (this.ws && this.connected) {
      this.ws.send(JSON.stringify(msg))
    } else {
      this._queue.push(msg)
    }
  }

  _dispatch(msg) {
    const list = this.handlers.get(msg.type)
    if (list) for (const fn of list) fn(msg)
  }

  _emitState(connected) {
    for (const fn of this.stateHandlers) fn(connected)
  }
}
