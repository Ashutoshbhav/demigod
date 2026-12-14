// The command guard against its full case table. Only text is classified.
// Nothing in the table is ever run. The same table runs under plain Node with
// "node tests/guard_run.mjs".
import { expect, test } from 'claude-code/testing'
import { classify } from '../hooks/guard/classify.js'
import { BASE, CASES } from './guard_cases.js'

const SHELL = { b: 'bash', p: 'powershell' }

for (const shell of ['b', 'p']) {
  for (const level of ['safe', 'caution', 'danger']) {
    test(`guard: ${SHELL[shell]} commands that must be ${level}`, () => {
      const wrong = []
      for (const [sh, command, want, extra] of CASES) {
        if (sh !== shell || want !== level) continue
        const got = classify(command, { ...BASE, ...(extra || {}), shell: SHELL[sh] })
        if (got.level !== want) wrong.push(`${got.level} (${got.rule}): ${command.slice(0, 120)}`)
      }
      expect(wrong).toEqual([])
    })
  }
}

test('guard: a danger answer says why in one plain sentence', () => {
  const got = classify('rm -rf ~/Documents', { ...BASE, shell: 'bash' })
  expect(got.level).toBe('danger')
  expect(got.rule).toBe('delete-outside')
  expect(got.reason).toBe('This deletes a folder outside this project: C:/Users/sam/Documents')
  expect(got.target).toBe('C:/Users/sam/Documents')
})

test('guard: input it cannot read is held, not let through', () => {
  for (const bad of [undefined, null, 5, {}, []]) {
    const got = classify(bad, { ...BASE, shell: 'bash' })
    expect(got.level).toBe('danger')
    expect(got.rule).toBe('guard-error')
  }
})

test('guard: works with missing or odd context', () => {
  for (const ctx of [undefined, null, {}, { shell: 'bash' }, { cwd: 5, home: null, tmp: [], root: {} }]) {
    expect(classify('ls -la', ctx).level).toBe('safe')
    expect(classify('rm -rf /', ctx).level).toBe('danger')
  }
})

test('guard: long commands get an answer quickly', () => {
  const long = [
    ['echo ' + 'word '.repeat(40000), 'safe'],
    ['rm -rf ' + 'some/file/name.txt '.repeat(20000), 'danger'],
    ['cd a;'.repeat(40000), 'danger'],
    ['('.repeat(200000), 'danger'],
    ['xargs '.repeat(30000), 'danger'],
  ]
  for (const [command, level] of long) {
    const start = Date.now()
    expect(classify(command, { ...BASE, shell: 'bash' }).level).toBe(level)
    // Normally well under 300 ms. The wider limit allows for a busy machine.
    expect(Date.now() - start).toBeLessThan(1500)
  }
})
