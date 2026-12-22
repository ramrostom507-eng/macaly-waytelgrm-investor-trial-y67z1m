import { describe, expect, it } from 'vitest'
import { insertAtSelection } from './emoji-insert'

describe('insertAtSelection', () => {
  it('inserts at the caret in the middle of the text', () => {
    expect(insertAtSelection('hello world', 5, 5, '😊', 4000)).toEqual({ text: 'hello😊 world', caret: 5 + '😊'.length })
  })

  it('appends at the end and into an empty field', () => {
    expect(insertAtSelection('hi', 2, 2, '👍', 4000).text).toBe('hi👍')
    expect(insertAtSelection('', 0, 0, '👍', 4000)).toEqual({ text: '👍', caret: 2 })
  })

  it('replaces a selected range', () => {
    expect(insertAtSelection('abcdef', 1, 4, '🔥', 4000)).toEqual({ text: 'a🔥ef', caret: 1 + '🔥'.length })
  })

  it('handles a reversed or out-of-range selection', () => {
    expect(insertAtSelection('abc', 3, 1, '✨', 4000).text).toBe('a✨')
    expect(insertAtSelection('abc', -5, 99, '✨', 4000).text).toBe('✨')
  })

  it('keeps ZWJ sequences whole and moves the caret past all of them', () => {
    const heart = '❤️‍🔥'
    const r = insertAtSelection('ab', 1, 1, heart, 4000)
    expect(r.text).toBe('a' + heart + 'b')
    expect(r.caret).toBe(1 + heart.length)
  })

  it('never cuts the existing text or half an emoji when the limit is reached', () => {
    const full = 'x'.repeat(3999)
    expect(insertAtSelection(full, 3999, 3999, '😊', 4000)).toEqual({ text: full, caret: 3999 })
    // Replacing a selection frees room again.
    expect(insertAtSelection(full, 3997, 3999, '😊', 4000).text).toBe('x'.repeat(3997) + '😊')
  })
})
