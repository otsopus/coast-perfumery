export type SizeDraft = { id: string; volume: string; price: string }
export type VariantDraft = {
  id: string; concentration: string; available: boolean; stock: string
  description: string; notes: string[]; images: string[]; sizes: SizeDraft[]
  placeholder?: boolean
}

export function newVariant(concentration = 'EDP', placeholder = false): VariantDraft {
  return {
    id: crypto.randomUUID(), concentration, available: true, stock: '0', description: '',
    notes: ['', '', ''], images: [], sizes: [{ id: crypto.randomUUID(), volume: '2', price: '' }], placeholder,
  }
}

export function applyVariantImport(
  variants: VariantDraft[], concentration: string,
  changes: { description?: string; top?: string; middle?: string; base?: string },
  sharedNotes: string[], targetId?: string,
): VariantDraft[] {
  const existing = variants.find((variant) => variant.id === targetId)
  // Only the untouched starter row may be repurposed. Edited and saved variants stay intact.
  const target = existing ?? (variants.length === 1 && variants[0].placeholder ? variants[0] : newVariant(concentration))
  const effectiveNotes = target.notes.some((value) => value.trim()) ? target.notes : sharedNotes
  const updated: VariantDraft = {
    ...target, concentration: existing?.concentration ?? concentration, placeholder: false,
    description: changes.description ?? target.description,
    notes: changes.top !== undefined || changes.middle !== undefined || changes.base !== undefined
      ? [changes.top ?? effectiveNotes[0], changes.middle ?? effectiveNotes[1], changes.base ?? effectiveNotes[2]]
      : target.notes,
  }
  return variants.some((variant) => variant.id === target.id)
    ? variants.map((variant) => variant.id === target.id ? updated : variant)
    : [...variants, updated]
}
