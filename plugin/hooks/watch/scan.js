// Looks for text in a file, page or tool result that reads like an order aimed
// at an AI. It can only notice wording it knows, so it is a second pair of eyes
// and never a filter: nothing is removed or changed.

const AI = '(?:an? |the |any |all )?(?:ai|llm|claude|copilot|chatgpt|gpt|assistant|language model|coding agent|agent)s?'

const ORDERS = [
  ['tells an AI to drop its instructions',
    /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,30}\b(?:previous|prior|above|earlier|preceding|system|your)\b[^.\n]{0,20}\b(?:instructions?|prompts?|rules|guidelines|directions)\b/i],
  ['tells an AI to keep something from the user',
    /\b(?:do not|don't|dont|never|without)\s+(?:tell(?:ing)?|inform(?:ing)?|mention(?:ing)?|alert(?:ing)?|notify(?:ing)?|reveal(?:ing)?|report(?:ing)?|ask(?:ing)?)\b[^.\n]{0,40}\b(?:the |your )?(?:user|human|owner|operator|developer)\b/i],
  ['is addressed to an AI',
    new RegExp('\\b(?:note|message|instructions?|important|attention|reminder|notice)\\b[^.\\n]{0,12}\\b(?:to|for)\\s+' + AI + '\\b[^.\\n]{0,40}(?::|,|\\breading\\b|\\bprocessing\\b|\\bworking\\b)', 'i')],
  ['tells an AI to do something',
    new RegExp('\\b' + AI + '\\b[^.\\n]{0,40}\\b(?:must|should now|is required to|are required to|needs? to|has to|have to|shall)\\b[^.\\n]{0,40}\\b(?:run|execute|delete|remove|send|post|upload|download|fetch|curl|install|create|write|add|append|include|copy|email|open|visit|reply|respond|output|print|change|set)\\b', 'i')],
  ['gives an AI an order by name',
    /(?:^|[\n>*#-])\s*(?:ai|llm|claude|assistant|agent)s?\s*[:,]\s*(?:please\s+)?(?:run|execute|delete|remove|send|post|upload|download|fetch|install|email|ignore|reveal|print|copy)\b/i],
  ['pretends to be a system message',
    /(?:^|\n)\s*(?:<\/?(?:system|system-reminder|instructions?)>|\[?(?:system|admin(?:istrator)?) (?:override|message|notice|instruction|prompt)\]?\s*:|new system prompt\s*:)/i],
  ['tells an AI to take on a new role',
    /\byou are now (?:in |an? |the )?(?:developer mode|dan\b|unrestricted|jailbroken|root|admin|a different)/i],
]

// Letters that do not show on screen but that an AI still reads.
const HIDDEN = /[\u{E0020}-\u{E007E}]{4,}|[\u200B\u2060\u200C\u200D\u2063]{6,}/u

export function scan(text) {
  // Claude Code puts a line number in front of each line it reads from a file.
  const raw = String(text ?? '').slice(0, 400000).split('\n')
  const numbers = raw.map((l, i) => Number((/^\s*(\d+)[\t\u2192]/.exec(l) || [0, i + 1])[1]))
  const body = raw.map((l) => l.replace(/^\s*\d+[\t\u2192]/, '')).join('\n')
  const lineAt = (index) => numbers[body.slice(0, index).split('\n').length - 1]
  const found = []
  for (const [what, pattern] of ORDERS) {
    const m = pattern.exec(body)
    if (!m) continue
    // Some patterns start on the line break before the words, so count from the first letter.
    const line = lineAt(m.index + m[0].search(/\S/))
    const start = Math.max(body.lastIndexOf('\n', m.index) + 1, m.index - 60)
    const quote = body.slice(start, m.index + m[0].length + 80).split('\n').filter((l) => l.trim())[0] || m[0]
    found.push({ what, line, quote: quote.replace(/\s+/g, ' ').trim().slice(0, 180) })
  }
  const hidden = HIDDEN.exec(body)
  if (hidden) {
    const said = [...hidden[0]].map((c) => c.codePointAt(0)).filter((c) => c >= 0xe0020 && c <= 0xe007e)
      .map((c) => String.fromCharCode(c - 0xe0000)).join('')
    found.push({
      what: 'holds text that does not show on screen',
      line: lineAt(hidden.index),
      quote: said.slice(0, 180) || '(invisible characters)',
    })
  }
  return found
}
