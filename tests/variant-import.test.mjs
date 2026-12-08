import test from 'node:test'
import assert from 'node:assert/strict'
import { applyVariantImport, newVariant } from '../src/variantDraft.ts'

test('EDT import replaces the untouched default EDP row without an Add step', () => {
  const starter = newVariant('EDP', true)
  const result = applyVariantImport([starter], 'EDT', { description: 'EDT description', top: 'Bergamot' }, ['', 'Shared middle', 'Shared base'])
  assert.equal(result.length, 1)
  assert.equal(result[0].id, starter.id)
  assert.equal(result[0].concentration, 'EDT')
  assert.equal(result[0].description, 'EDT description')
  assert.deepEqual(result[0].notes, ['Bergamot', 'Shared middle', 'Shared base'])
  assert.equal(result[0].placeholder, false)
  assert.equal(result[0].stock, '0')
  assert.equal(result[0].sizes[0].price, '')
  assert.equal(starter.concentration, 'EDP')
})

test('an edited default EDP row is preserved when importing EDT', () => {
  const edited = { ...newVariant('EDP'), stock: '75', description: 'My EDP details', notes: ['EDP top', '', ''], sizes: [{ id: 'size', volume: '5', price: '300' }] }
  const result = applyVariantImport([edited], 'EDT', { description: 'EDT details' }, ['', '', ''])
  assert.equal(result.length, 2)
  assert.deepEqual(result[0], edited)
  assert.equal(result[1].concentration, 'EDT')
  assert.equal(result[1].description, 'EDT details')
  assert.notEqual(result[1].id, edited.id)
})

test('a saved variant with default-looking values is never repurposed', () => {
  const saved = newVariant('EDP')
  delete saved.placeholder
  const result = applyVariantImport([saved], 'EDT', { top: 'EDT top' }, ['', '', ''])
  assert.equal(result.length, 2)
  assert.deepEqual(result[0], saved)
})

test('importing into an existing matching variant preserves its stock, sizes, and ID', () => {
  const edp = newVariant('EDP')
  const edt = { ...newVariant('EDT'), stock: '45', notes: ['Manual top', 'Manual middle', 'Manual base'], sizes: [{ id: 'size', volume: '2', price: '150' }] }
  const result = applyVariantImport([edp, edt], 'EDT', { description: 'Imported description', top: 'Imported top' }, ['Shared top', '', ''], edt.id)
  assert.equal(result.length, 2)
  assert.deepEqual(result[0], edp)
  assert.equal(result[1].id, edt.id)
  assert.equal(result[1].stock, '45')
  assert.deepEqual(result[1].sizes, edt.sizes)
  assert.deepEqual(result[1].notes, ['Imported top', 'Manual middle', 'Manual base'])
})

test('custom concentrations are created on import without discarding other drafts', () => {
  const starter = newVariant('EDP', true)
  const edt = newVariant('EDT')
  const result = applyVariantImport([starter, edt], 'Parfum Absolu', { description: 'Custom version' }, ['', '', ''])
  assert.equal(result.length, 3)
  assert.deepEqual(result.slice(0, 2), [starter, edt])
  assert.equal(result[2].concentration, 'Parfum Absolu')
})

test('existing concentration spelling and unselected notes survive an import', () => {
  const existing = { ...newVariant('eau de toilette'), description: 'My corrected description' }
  const result = applyVariantImport([existing], 'EDT', { base: 'Imported base' }, ['Shared top', 'Shared middle', 'Shared base'], existing.id)
  assert.equal(result[0].concentration, 'eau de toilette')
  assert.equal(result[0].description, 'My corrected description')
  assert.deepEqual(result[0].notes, ['Shared top', 'Shared middle', 'Imported base'])
})
