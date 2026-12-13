// OpenAI-compatible HTTP client — targets llama-server's /v1/chat/completions.
// Wraps the response into the same shape the runner and cache expect
// (content, latencyMs, tokensPerSec, promptEvalRate, etc.).
'use strict'

const http = require('node:http')
const https = require('node:https')

class OpenAIClient {
  constructor(host, timeoutMs) {
    this.host = host
    this.timeoutMs = timeoutMs
  }

  _post(url, body) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(url)
      const mod = parsed.protocol === 'https:' ? https : http
      const payload = JSON.stringify(body)
      const req = mod.request({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      }, (res) => {
        let data = ''
        res.on('data', chunk => data += chunk)
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300)
            return reject(new Error(`HTTP ${res.statusCode}: ${data}`))
          try { resolve(JSON.parse(data)) } catch (e) { reject(e) }
        })
      })
      req.on('error', reject)
      req.write(payload)
      req.end()
    })
  }

  // Strip HTML-style thinking tags that Qwen4 reasoning outputs
  _cleanContent(text) {
    if (!text) return ''
    // Remove <anthropic thinking>...</thinking> tags
    return text.replace(/<anthropic thinking>[\s\S]*?<\/anthropic thinking>/g, '').trim()
  }

  async warmup(model) {
    await this.chat(model, [{ role: 'user', content: 'Hi' }], {}).catch(() => {})
  }

  async unload(model) {
    await this._post(`${this.host}/v1/chat/completions`, { model, messages: [], stream: false, n: 1 }).catch(() => {})
  }

  async chat(model, messages, options = {}, hostOverride) {
    const start = Date.now()
    const url = `${hostOverride || this.host}/v1/chat/completions`
    const body = {
      model,
      messages,
      stream: false,
      temperature: options.temperature ?? 0.7,
      top_p: options.top_p ?? 0.95,
    }
    const data = await Promise.race([
      this._post(url, body),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`chat timeout after ${this.timeoutMs / 1000}s`)), this.timeoutMs)
      ),
    ])

    // OpenAI response: message.content + usage
    const choice = data.choices?.[0]
    const usage = data.usage
    const content = this._cleanContent(choice?.message?.content ?? '')

    const latencyMs = Date.now() - start
    const responseTokens = usage?.completion_tokens ?? null
    const promptTokens = usage?.prompt_tokens ?? null

    let tokensPerSec = null
    if (responseTokens && latencyMs > 0) {
      tokensPerSec = Math.round(responseTokens / (latencyMs / 1000))
    }

    return {
      content,
      latencyMs,
      tokensPerSec,
      promptTokens,
      responseTokens,
      loadDurationMs: null,
      promptEvalRate: null,
    }
  }
}

module.exports = OpenAIClient
