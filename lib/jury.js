const fs = require('fs')
const path = require('path')
const config = require('../config')
const OpenAIClient = require('./openai')
const cache = require('./cache')
const { parseJudgeResponse } = require('./parse-judge')

const jurorHost = (juror) => (config.jurorHosts && config.jurorHosts[juror]) || config.jurorHost

const JUDGE_SYSTEM = `You are a strict, impartial technical evaluator.

RULES — read carefully:
- You do NOT know which AI model produced the response you are scoring. Do not guess.
- Do NOT favor responses that resemble your own writing style, structure, or vocabulary.
- "Familiar" feeling responses are a bias signal, not a quality signal.
- A different approach is not automatically wrong.
- Score 5 only for genuinely excellent work. Be aggressive about identifying flaws.
- Score each dimension independently against the rubric — do not let overall impression override it.`

function buildJudgePrompt(prompt, response) {
  const truncated = response.length > config.maxJudgeResponseChars
    ? response.slice(0, config.maxJudgeResponseChars) + '\n\n[... truncated for evaluation ...]'
    : response
  return `## Prompt given to the model:
${prompt}

## Model's response:
${truncated}

## Evaluate step by step:
1. What exactly did the prompt ask for?
2. Did the response fulfill it completely? What is missing or incorrect?
3. Is it concise, or does it pad with preamble / repetition / filler?
4. Is the output format correct for this task?

## Then score these dimensions on a 0–1000 scale (integers, not buckets):
- instruction_following: Did it do exactly what was asked? (0 = totally wrong, 1000 = perfect)
- correctness: Is the content accurate and correct? (0 = full of errors, 1000 = flawless)
- conciseness: No padding, unnecessary preamble, or repetition? (0 = bloated, 1000 = tight)
- format_compliance: Correct output format for this task? (0 = wrong format, 1000 = exact)

Return your evaluation as JSON on the final line. No markdown fences.
{"reasoning": "<2-3 sentence summary of evaluation>", "scores": {"instruction_following": N, "correctness": N, "conciseness": N, "format_compliance": N}}`
}

async function judgeOne(client, juror, responseData) {
  const { scenario, promptId, model: candidate, prompt, content } = responseData
  const cachePath = cache.scorePath(config.resultsDir, scenario, promptId, candidate, juror)
  if (cache.read(cachePath)) return

  try {
    const result = await client.chat(
      juror,
      [
        { role: 'system', content: JUDGE_SYSTEM },
        { role: 'user', content: buildJudgePrompt(prompt, content) },
      ],
      { temperature: config.judgeTemp, think: false },
      jurorHost(juror)
    )
    const parsed = parseJudgeResponse(result.content)
    const isSelfJudge = candidate === juror
    cache.write(cachePath, {
      scenario, promptId, candidate, juror, isSelfJudge,
      reasoning: parsed.reasoning,
      scores: parsed.scores,
      tokensPerSec: result.tokensPerSec,
    })
    const scoreStr = Object.values(parsed.scores).join('/')
    const tag = isSelfJudge ? ' [self]' : ''
    console.log(`  SCORED ${candidate}/${promptId} by ${juror}${tag}: [${scoreStr}]`)
  } catch (err) {
    console.log(`  ERR   ${candidate}/${promptId} by ${juror}: ${err.message}`)
    if (err.message.includes('timeout')) {
      cache.write(cachePath, { scenario, promptId, candidate, juror, skipped: true, reason: err.message })
      console.log(`  SKIP  ${candidate}/${promptId} by ${juror}: tombstoned (delete score file to retry)`)
    }
  }
}

async function run() {
  const client = new OpenAIClient(config.jurorHost, config.chatTimeoutMs)
  const responsesDir = path.join(config.resultsDir, 'responses')
  if (!fs.existsSync(responsesDir)) {
    console.log('[jury] no responses cached — run runner first'); return
  }

  const responses = fs.readdirSync(responsesDir)
    .filter(f => f.endsWith('.json'))
    .map(f => cache.read(path.join(responsesDir, f)))
    .filter(Boolean)

  const jurors = config.jurors ?? config.candidates
  console.log(`[jury] ${responses.length} responses × ${jurors.length} jurors`)

  // group by juror — each model scores its full pass
  for (const juror of jurors) {
    const host = jurorHost(juror)
    const pending = responses.filter(r => {
      const cp = cache.scorePath(config.resultsDir, r.scenario, r.promptId, r.model, juror)
      return !cache.read(cp)
    })
    if (!pending.length) {
      console.log(`\n[jury] juror: ${juror} (${host}) — all cached, skipping`)
      continue
    }
    console.log(`\n[jury] juror: ${juror} (${host}) — scoring... (${pending.length} pending)`)
    for (const responseData of responses) {
      await judgeOne(client, juror, responseData)
    }
    console.log(`[jury] done with ${juror}`)
  }

  console.log('\n[jury] done')
}

module.exports = { run }
