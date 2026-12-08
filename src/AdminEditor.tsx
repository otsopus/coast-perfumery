import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ImagePlus, Plus, Trash2 } from 'lucide-react'
import { catalogImageUrl, concentrations, defaultOccasions, effectiveNotes, genders, profiles, samplePhotos } from './catalog'
import type { Notes, Perfume } from './catalog'
import { RequiredFieldsHint, RequiredLabel } from './FormLabels'
import type { StaffListing, StaffListingDraft } from './supabase'
import { FragranceImporter } from './FragranceImporter'
import type { ImportValues } from './FragranceImporter'
import { FragranceCredit } from './FragranceCredit'
import type { FragranceSuggestion, ImportField } from '../supabase/functions/_shared/fragrance'
import { concentrationKey, concentrationOptions, concentrationsMatch, mapConcentration } from '../supabase/functions/_shared/fragrance'
import { applyVariantImport, newVariant } from './variantDraft'
import type { VariantDraft } from './variantDraft'

const nextId = () => crypto.randomUUID()
const noteLabels = ['Top notes', 'Middle notes', 'Base notes']
const splitTags = (value: string) => [...new Map(value.split(',').map((part) => part.trim()).filter(Boolean).map((tag) => [tag.toLowerCase(), tag])).values()]
const toNotes = (values: string[]): Notes => [splitTags(values[0]), splitTags(values[1]), splitTags(values[2])]

function PhotoEditor({ label, images, required, onChange, onStage }: {
  label: string; images: string[]; required?: boolean; onChange: (images: string[]) => void; onStage: (file: File) => string
}) {
  const [error, setError] = useState('')

  function selectPhotos(files: FileList | null) {
    if (!files?.length) return
    const selected = Array.from(files)
    if (selected.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024)) {
      setError('Choose JPEG, PNG, or WebP images up to 4 MB each.')
      return
    }
    if (images.length + selected.length > 6) {
      setError('Use up to six photos.')
      return
    }
    onChange([...images, ...selected.map(onStage)])
    setError('')
  }

  return (
    <fieldset className="photo-editor">
      <legend>{required ? <RequiredLabel>{label}</RequiredLabel> : label}</legend>
      {required && <p className="sr-only">Add at least one listing photo.</p>}
      {images.length > 0 && <div className="admin-thumbnails">
        {images.map((image, index) => <div className="admin-photo" key={index}>
          <img src={catalogImageUrl(image)} alt={`Photo ${index + 1}`} />
          {index === 0 ? <small>Cover photo</small> : <button className="text-button" type="button" onClick={() => onChange([image, ...images.filter((_, i) => i !== index)])}>Make cover</button>}
          <button className="icon-button" type="button" aria-label={`Remove photo ${index + 1} from ${label}`} onClick={() => onChange(images.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
        </div>)}
      </div>}
      <div className="photo-controls">
        <label className="file-picker secondary-button"><ImagePlus size={17} /> Upload photos
          <input type="file" className="sr-only" aria-label={`Upload ${label.toLowerCase()}`} accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => {
            selectPhotos(event.target.files)
            event.target.value = ''
          }} />
        </label>
        <label className="field">
          <span className="sr-only">{label} sample photos</span>
          <select value="" onChange={(event) => {
            if (images.length >= 6) { setError('Use up to six photos.'); return }
            if (!images.includes(event.target.value)) onChange([...images, event.target.value])
            setError('')
          }}>
            <option value="">Add sample photo</option>
            {samplePhotos.map(({ name, image }) => <option key={name} value={image}>{name}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </fieldset>
  )
}

function TagField({ label, value, onChange, suggestions }: {
  label: string; value: string; onChange: (value: string) => void; suggestions: string[]
}) {
  return <div className="tag-field">
    <label className="field">{label}<input value={value} onChange={(event) => onChange(event.target.value)} placeholder="Separate tags with commas" maxLength={300} /></label>
    <label className="field"><span className="sr-only">Reuse {label.toLowerCase()}</span>
      <select value="" onChange={(event) => onChange([...splitTags(value), event.target.value].join(', '))}>
        <option value="">Reuse a tag</option>
        {suggestions.filter((suggestion) => !splitTags(value).some((tag) => tag.toLowerCase() === suggestion.toLowerCase())).map((suggestion) => <option key={suggestion}>{suggestion}</option>)}
      </select>
    </label>
  </div>
}

function EditorSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel editor-section"><h2>{title}</h2>{children}</section>
}

export function AdminEditor({ perfume, catalog, busy, saveError, onSave, onCancel }: {
  perfume?: StaffListing; catalog: Perfume[]; busy: boolean; saveError: string
  onSave: (perfume: StaffListingDraft, files: ReadonlyMap<string, File>) => void; onCancel: () => void
}) {
  const [name, setName] = useState(perfume?.name ?? '')
  const [brand, setBrand] = useState(perfume?.brand ?? '')
  const [description, setDescription] = useState(perfume?.description ?? '')
  const [profile, setProfile] = useState<Perfume['profile']>(perfume?.profile ?? 'Fresh')
  const [gender, setGender] = useState<Perfume['gender']>(perfume?.gender ?? 'Unisex')
  const [touchedDefaults, setTouchedDefaults] = useState<ImportField[]>([])
  const [available, setAvailable] = useState(perfume?.available ?? true)
  const [published, setPublished] = useState(perfume?.published ?? true)
  const [importSources, setImportSources] = useState(perfume?.importSources ?? [])
  const [notes, setNotes] = useState(() => perfume?.notes?.map((group) => group.join(', ')) ?? ['', '', ''])
  const [occasions, setOccasions] = useState(perfume?.occasions.join(', ') ?? '')
  const [images, setImages] = useState(() => perfume ? [perfume.image, ...(perfume.gallery ?? [])] : [])
  const [variants, setVariants] = useState<VariantDraft[]>(() => perfume?.variants.map((variant) => ({
    id: variant.id, concentration: variant.concentration, available: variant.available, stock: String(variant.remainingMl),
    description: variant.description ?? '', notes: variant.notes?.map((group) => group.join(', ')) ?? ['', '', ''],
    images: variant.images ?? [], sizes: variant.sizes.map((size) => ({ id: size.id, volume: String(size.ml), price: String(size.centavos / 100) })),
  })) ?? [newVariant('EDP', true)])
  const [error, setError] = useState('')
  const files = useRef(new Map<string, File>())
  useEffect(() => {
    const previews = files.current
    return () => {
      for (const url of previews.keys()) URL.revokeObjectURL(url)
      previews.clear()
    }
  }, [])

  function stagePhoto(file: File) {
    const url = URL.createObjectURL(file)
    files.current.set(url, file)
    return url
  }
  const noteSuggestions = [...new Set(catalog.flatMap((item) => item.variants.flatMap((variant) => effectiveNotes(item, variant).flat())))].sort()
  const occasionSuggestions = [...new Set([...defaultOccasions, ...catalog.flatMap((item) => item.occasions)])].sort()
  const knownConcentrations = concentrationOptions([...catalog.flatMap((item) => item.variants.map((variant) => variant.concentration)), ...variants.map((variant) => variant.concentration)])
  const freeConcentration = concentrations.find((concentration) => !variants.some((variant) => concentrationsMatch(variant.concentration, concentration)))

  function patchVariant(id: string, patch: Partial<VariantDraft>) {
    setVariants((current) => current.map((variant) => variant.id === id ? { ...variant, ...patch, placeholder: false } : variant))
  }

  function importCurrent(targetId: string): ImportValues {
    const variant = variants.find(({ id }) => id === targetId)
    const effective = variant?.notes.some((value) => value.trim()) ? variant.notes : notes
    return { name, brand, description: variant?.description || description, profile, gender, occasions, top: effective[0], middle: effective[1], base: effective[2] }
  }

  function applyImport(record: FragranceSuggestion, concentration: string, changes: Partial<ImportValues>) {
    const label = mapConcentration(concentration)
    const target = variants.find((variant) => concentrationsMatch(variant.concentration, label))
    const variantFields: ImportField[] = ['description', 'top', 'middle', 'base']
    if (Object.keys(changes).some((key) => variantFields.includes(key as ImportField)) && !concentrationsMatch(label, record.concentration)) return
    if (changes.name !== undefined) setName(changes.name)
    if (changes.brand !== undefined) setBrand(changes.brand)
    if (changes.profile && profiles.includes(changes.profile as Perfume['profile'])) setProfile(changes.profile as Perfume['profile'])
    if (changes.gender && genders.includes(changes.gender as Perfume['gender'])) setGender(changes.gender as Perfume['gender'])
    if (changes.occasions !== undefined) setOccasions(changes.occasions)
    setTouchedDefaults((previous) => [...new Set([...previous, ...Object.keys(changes) as ImportField[]])])
    if (label && concentrationsMatch(label, record.concentration)) {
      setVariants((current) => applyVariantImport(current, label, changes, notes, target?.id))
    }
    setImportSources((previous) => [...previous, {
      provider: '10ml', id: record.id, url: 'https://10ml.com/perfume-api', importedAt: new Date().toISOString(),
      concentration: record.concentration, fields: Object.keys(changes) as ImportField[],
    }])
    setError('')
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const cleanedName = name.trim()
    const cleanedBrand = brand.trim()
    if (!cleanedName || !cleanedBrand || !images.length) {
      setError('Enter a name and brand, then add a cover photo.')
      return
    }
    if (!variants.length || variants.some(({ concentration }) => !mapConcentration(concentration)) || new Set(variants.map(({ concentration }) => concentrationKey(concentration))).size !== variants.length) {
      setError('Enter a concentration label of up to 80 characters for each variant and keep labels unique.')
      return
    }
    for (const variant of variants) {
      const stock = Number(variant.stock)
      const volumes = variant.sizes.map(({ volume }) => Number(volume))
      if (!/^\d+(?:\.\d{1,2})?$/.test(variant.stock) || stock > 999999.99 || !variant.sizes.length || new Set(volumes).size !== volumes.length
        || variant.sizes.some(({ volume, price }) => !/^\d+(?:\.\d{1,2})?$/.test(volume) || Number(volume) <= 0
          || Number(volume) > 999999.99
          || !/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0 || Math.round(Number(price) * 100) > 2147483647)) {
        setError(`Check ${variant.concentration}. Enter a nonnegative stock count and unique, positive sizes with prices of up to two decimal places.`)
        return
      }
    }
    const baseSlug = cleanedName.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'perfume'
    let id = perfume?.id ?? baseSlug
    for (let suffix = 2; !perfume && catalog.some((item) => item.id === id); suffix++) id = `${baseSlug}-${suffix}`
    setError('')
    onSave({
      id, name: cleanedName, brand: cleanedBrand, description: description.trim(), profile, gender, available, published, importSources,
      image: images[0], gallery: images.slice(1), notes: toNotes(notes), occasions: splitTags(occasions),
      variants: variants.map((variant) => {
        const original = perfume?.variants.find(({ id }) => id === variant.id)
        return {
          id: variant.id,
          concentration: original?.concentration ?? mapConcentration(variant.concentration)!, available: variant.available, remainingMl: Number(variant.stock),
          description: variant.description.trim() || undefined, notes: variant.notes.some((value) => value.trim()) ? toNotes(variant.notes) : undefined,
          images: variant.images.length ? variant.images : undefined,
          sizes: variant.sizes.map(({ id: sizeId, volume, price }) => {
            const ml = Number(volume)
            const originalSize = original?.sizes.find(({ id }) => id === sizeId)
            return { id: originalSize && originalSize.ml !== ml ? nextId() : sizeId, ml, centavos: Math.round(Number(price) * 100) }
          }).sort((a, b) => a.ml - b.ml),
        }
      }),
    }, files.current)
  }

  return <form className="admin-editor" onSubmit={save}>
    <div className="contents" inert={busy}>
    <FragranceImporter listingQuery={[brand.trim(), name.trim()].filter(Boolean).join(' ')} targets={variants} getCurrent={importCurrent} untouchedDefaults={perfume ? [] : (['profile', 'gender'] as ImportField[]).filter((field) => !touchedDefaults.includes(field))} onApply={applyImport} />
    <EditorSection title="Listing details">
      <RequiredFieldsHint />
      <div className="form-grid">
        <label className="field"><RequiredLabel>Perfume name</RequiredLabel><input required value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
        <label className="field"><RequiredLabel>Brand</RequiredLabel><input required value={brand} maxLength={80} onChange={(event) => setBrand(event.target.value)} /></label>
        <label className="field"><RequiredLabel>Scent profile</RequiredLabel><select required value={profile} onChange={(event) => { setProfile(event.target.value as Perfume['profile']); setTouchedDefaults((previous) => [...previous, 'profile']) }}>{profiles.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="field"><RequiredLabel>Gender</RequiredLabel><select required value={gender} onChange={(event) => { setGender(event.target.value as Perfume['gender']); setTouchedDefaults((previous) => [...previous, 'gender']) }}>{genders.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="field form-wide">Description<textarea rows={3} value={description} maxLength={1500} onChange={(event) => setDescription(event.target.value)} /></label>
      </div>
      <label className="switch-label"><input type="checkbox" checked={available} onChange={(event) => setAvailable(event.target.checked)} /> Make listing orderable</label>
      {perfume && <label className="switch-label"><input type="checkbox" checked={published} onChange={(event) => setPublished(event.target.checked)} /> Show on the storefront</label>}
      {importSources.length > 0 && <div className="import-history"><FragranceCredit /><p className="muted">Imported details remain editable. Looking up a perfume again only changes fields you select.</p>
        <details><summary>Import history</summary><ul>{importSources.map((source, index) => <li key={index}>{source.id} · {source.concentration || 'Unspecified concentration'} · {new Date(source.importedAt).toLocaleDateString()} · {source.fields.join(', ')}</li>)}</ul></details>
      </div>}
    </EditorSection>
    <EditorSection title="Shared photos and notes">
      <PhotoEditor label="Listing photos" images={images} required onChange={setImages} onStage={stagePhoto} />
      <TagField label="Occasions" value={occasions} onChange={setOccasions} suggestions={occasionSuggestions} />
      {notes.map((value, index) => <TagField key={index} label={noteLabels[index]} value={value} suggestions={noteSuggestions} onChange={(change) => setNotes(notes.map((current, i) => i === index ? change : current))} />)}
    </EditorSection>
    <EditorSection title="Concentrations and decant prices">
      {variants.map((variant) => <fieldset className="variant-editor" key={variant.id}>
        <legend>{variant.concentration} variant</legend>
        <div className="form-grid">
          <label className="field"><RequiredLabel>Concentration</RequiredLabel><input required list={`concentrations-${variant.id}`} value={variant.concentration} maxLength={80} placeholder="Choose or enter a concentration" disabled={perfume?.variants.some(({ id }) => id === variant.id)} onChange={(event) => patchVariant(variant.id, { concentration: event.target.value })} />
            <datalist id={`concentrations-${variant.id}`}>{knownConcentrations.filter((value) => !variants.some((other) => other.id !== variant.id && concentrationsMatch(other.concentration, value))).map((value) => <option key={value} value={value} />)}</datalist>
          </label>
          {perfume?.variants.some(({ id }) => id === variant.id)
            ? <p className="notice">Remaining volume is managed in Inventory.</p>
            : <label className="field"><RequiredLabel>Initial stock (mL)</RequiredLabel><input required type="number" min="0" step="0.01" value={variant.stock} onChange={(event) => patchVariant(variant.id, { stock: event.target.value })} /></label>}
        </div>
        <label className="switch-label"><input type="checkbox" checked={variant.available} onChange={(event) => patchVariant(variant.id, { available: event.target.checked })} /> Make {variant.concentration} orderable</label>
        <div className="size-editor">
          {variant.sizes.map((size, index) => <div className="size-editor-row" key={size.id}>
            <label className="field"><RequiredLabel>Size (mL)</RequiredLabel><input required type="number" min=".01" step=".01" value={size.volume} onChange={(event) => patchVariant(variant.id, { sizes: variant.sizes.map((entry) => entry.id === size.id ? { ...entry, volume: event.target.value } : entry) })} /></label>
            <label className="field"><RequiredLabel>Price (₱)</RequiredLabel><input required type="number" min=".01" step=".01" value={size.price} onChange={(event) => patchVariant(variant.id, { sizes: variant.sizes.map((entry) => entry.id === size.id ? { ...entry, price: event.target.value } : entry) })} /></label>
            <button className="icon-button" type="button" aria-label={`Remove size ${index + 1} from ${variant.concentration}`} disabled={variant.sizes.length <= 1} onClick={() => patchVariant(variant.id, { sizes: variant.sizes.filter((entry) => entry.id !== size.id) })}><Trash2 size={16} /></button>
          </div>)}
          <button className="secondary-button" type="button" onClick={() => patchVariant(variant.id, { sizes: [...variant.sizes, { id: nextId(), volume: '', price: '' }] })}><Plus size={16} /> Add decant size</button>
        </div>
        <details className="editor-overrides">
          <summary>Concentration-specific details</summary>
          <label className="field">Description override<textarea value={variant.description} rows={2} maxLength={1500} onChange={(event) => patchVariant(variant.id, { description: event.target.value })} /></label>
          <PhotoEditor label={`${variant.concentration} photos`} images={variant.images} onChange={(photos) => patchVariant(variant.id, { images: photos })} onStage={stagePhoto} />
          {variant.notes.map((value, index) => <TagField key={index} label={`${variant.concentration} ${noteLabels[index].toLowerCase()}`} value={value} suggestions={noteSuggestions} onChange={(change) => patchVariant(variant.id, { notes: variant.notes.map((current, i) => i === index ? change : current) })} />)}
        </details>
        {variants.length > 1 && <button type="button" className="danger-text" onClick={() => setVariants(variants.filter(({ id }) => id !== variant.id))}>Remove {variant.concentration} variant</button>}
      </fieldset>)}
      <button className="secondary-button" type="button" onClick={() => setVariants([...variants, newVariant(freeConcentration ?? '')])}><Plus size={16} /> Add concentration</button>
    </EditorSection>
    </div>
    {(error || saveError) && <p className="notice field-error" role="alert">{error || saveError}</p>}
    <div className="editor-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : perfume ? 'Save listing' : 'Publish listing'}</button>
    </div>
  </form>
}
