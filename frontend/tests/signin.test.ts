import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanPassword } from '../src/lib/server.ts'

test('spaces copied along with a password are ignored; the password itself is not changed', () => {
  for (const pasted of [' Pass-word-123', 'Pass-word-123 ', '\tPass-word-123\r\n', ' Pass-word-123​', '﻿Pass-word-123']) assert.equal(cleanPassword(pasted), 'Pass-word-123')
  for (const kept of ['secret pass words', 'sssPass-word-123sss']) assert.equal(cleanPassword(kept), kept)
})
