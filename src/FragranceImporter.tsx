import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { applySelectedFields, concentrationOptions, concentrationsMatch, defaultImportFields, importValues, mapConcentration } from '../supabase/functions/_shared/fragrance'
import type { FragranceSuggestion, ImportField, LookupRequest, LookupResult } from '../supabase/functions/_shared/fragrance'
import { FragranceCredit } from './FragranceCredit'
import { lookupFragrances } from './fragranceLookup'

export type ImportValues = Record<ImportField, string>
const labels: Record<ImportField, string> = {
  name: 'Name', brand: 'Brand', profile: 'Scent profile', gender: 'Gender', occasions: 'Occasions',
  description: 'Description', top: 'Top notes', middle: 'Middle notes', base: 'Base notes',
}
const fields = Object.keys(labels) as ImportField[]
const variantFields: ImportField[] = ['description', 'top', 'middle', 'base']
type Target = { id: string; concentration: string }

export function FragranceImporter({ listingQuery, targets, getCurrent, untouchedDefaults, onApply }: {
  listingQuery: string; targets: Target[]; getCurrent: (targetId: string) => ImportValues
  untouchedDefaults: ImportField[]
  onApply: (record: FragranceSuggestion, concentration: string, changes: Partial<ImportValues>) => void
}) {
  const [query, setQuery] = useState(listingQuery)
  const [result, setResult] = useState<LookupResult | null>(null)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [preview, setPreview] = useState<FragranceSuggestion | null>(null)
  const [concentration, setConcentration] = useState('')
  const [selected, setSelected] = useState<ImportField[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const target = targets.find((target) => concentrationsMatch(target.concentration, concentration))
  const matches = concentrationsMatch(concentration, preview?.concentration)
  const choices = concentrationOptions([...targets.map((target) => target.concentration), preview?.concentration ?? ''])
  const current = getCurrent(target?.id ?? '')
  const values = preview ? importValues(preview) : {}
  const changes = preview ? applySelectedFields(current, preview, selected, matches) : {}

  function selectTarget(record: FragranceSuggestion, label: string) {
    setConcentration(label)
    const target = targets.find((target) => concentrationsMatch(target.concentration, label))
    setSelected(defaultImportFields(getCurrent(target?.id ?? ''), record, concentrationsMatch(label, record.concentration), untouchedDefaults))
  }

  async function lookup(input: Extract<LookupRequest, { kind: 'search' }>) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true); setError(''); setMessage(''); setPreview(null)
    try {
      const data = await lookupFragrances(input, controller.signal)
      if (controller.signal.aborted) return
      setResult(data); setSearchedQuery(input.query)
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Lookup failed. Please try again.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function chooseResult(record: FragranceSuggestion) {
    // Search already requests format=detailed. Keep the selected record's snapshot:
    // 10ML's detail endpoint can resolve an EDT ID to a different EDP record.
    setError(''); setMessage(''); setPreview(record)
    selectTarget(record, mapConcentration(record.concentration) ?? '')
  }

  function changeQuery(value: string) {
    request.current?.abort()
    setLoading(false); setQuery(value); setResult(null); setPreview(null); setError(''); setMessage('')
  }

  function search() {
    if (query.trim().length >= 3 && query.trim().length <= 120) void lookup({ kind: 'search', query: query.trim() })
  }

  return <section className="panel editor-section fragrance-import" aria-labelledby="fragrance-import-title">
    <div><h2 id="fragrance-import-title">Find perfume details</h2>
      <p className="muted">Search 10ML, choose the exact perfume, then review which fields to fill. You can edit everything before saving.</p>
    </div>
    <div className="lookup-search">
      <label className="field">Perfume or brand<input value={query} maxLength={120} placeholder="e.g. Dior Sauvage" onChange={(event) => changeQuery(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); if (!loading) search() }
      }} /></label>
      <button className="secondary-button" type="button" disabled={loading || query.trim().length < 3} onClick={search}><Search size={17} /> Search 10ML</button>
      {listingQuery.trim().length >= 3 && listingQuery !== query && <button className="text-button" type="button" onClick={() => changeQuery(listingQuery.slice(0, 120))}>Use listing name</button>}
    </div>
    {loading && <p role="status">Loading perfume details…</p>}
    {error && <p className="field-error" role="alert">{error} Manual entry is always available below.</p>}
    {result && <div className="lookup-results" aria-label="Perfume search results">
      <p role="status">{result.results.length ? `Results for “${searchedQuery}”. Choose a record to preview.` : 'No matching perfumes found. Try a different spelling or enter details manually.'}</p>
      {result.relaxed && <p className="notice">These are approximate matches. Check the brand, name, and concentration carefully.</p>}
      {result.results.map((record) => <button type="button" className="lookup-result" key={record.id} disabled={loading} aria-pressed={preview?.id === record.id} onClick={() => chooseResult(record)}>
        <strong>{record.name}</strong><span>{record.brand} · {record.concentration || 'Concentration not listed'} · {record.family || 'Family not listed'}</span>
      </button>)}
      {result.nextCursor && <button type="button" className="text-button" disabled={loading} onClick={() => void lookup({ kind: 'search', query: searchedQuery, cursor: result.nextCursor })}>Next results</button>}
    </div>}
    {preview && <div className="lookup-preview">
      <h3>Review {preview.name}</h3>
      <p>{preview.brand} · {preview.concentration || 'Concentration not listed'} · {preview.family || 'Family not listed'}</p>
      <label className="field">Import description and notes into<select value={concentration} onChange={(event) => selectTarget(preview, event.target.value)}>
        <option value="">Choose a matching concentration</option>
        {choices.map((choice) => <option value={choice} key={choice} disabled={!concentrationsMatch(choice, preview.concentration)}>{choice}</option>)}
      </select></label>
      {matches && !target && <p className="muted">Applying these details will set up {concentration}. Enter its stock and decant prices below before saving.</p>}
      {!matches && <p className="notice">10ML has not supplied a usable concentration. Verify and enter the concentration and its details manually below.</p>}
      {!preview.profile && <p className="notice">Choose the scent profile manually below; “{preview.family || 'Unknown'}” has no automatic mapping.</p>}
      <p className="muted">Empty fields and untouched defaults on new listings are selected automatically. Select any other existing field only when you want to replace it. Description and notes apply to the selected concentration.</p>
      <div className="lookup-table-wrap">
        <table className="lookup-table"><thead><tr><th scope="col">Import</th><th scope="col">Current value</th><th scope="col">10ML suggestion</th></tr></thead>
          <tbody>{fields.map((field) => {
            const disabled = !values[field] || (variantFields.includes(field) && !matches)
            return <tr key={field}><th scope="row"><label><input type="checkbox" checked={!disabled && selected.includes(field)} disabled={disabled} onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, field] : previous.filter((item) => item !== field))} /> {labels[field]}</label></th>
              <td>{current[field] || 'Empty'}</td><td>{values[field] || 'Not provided'}</td></tr>
          })}</tbody>
        </table>
      </div>
      <button type="button" className="secondary-button" disabled={!Object.keys(changes).length} onClick={() => {
        onApply(preview, concentration, changes)
        setPreview(null)
        setMessage(`Applied ${Object.keys(changes).length} field${Object.keys(changes).length === 1 ? '' : 's'}. Review the form below, then save your listing.`)
      }}>Apply selected fields</button>
    </div>}
    {message && <p role="status" className="notice">{message}</p>}
    {(result || preview) && <FragranceCredit />}
  </section>
}
