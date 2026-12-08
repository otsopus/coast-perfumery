import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Droplets, Flower2, Leaf, Search, SlidersHorizontal, Sun } from 'lucide-react'
import { effectiveNotes, formatPrice, genders, isOrderable, profiles, startingPrice } from './catalog'
import { concentrationOptions, concentrationsMatch } from '../supabase/functions/_shared/fragrance'
import type { StorefrontPerfume } from './catalog'
import { Modal } from './Modal'
import { RouteLink } from './navigation'
import { FragranceCredit } from './FragranceCredit'

const profileIcons: Partial<Record<(typeof profiles)[number], typeof Leaf>> = { Fresh: Droplets, Citrus: Sun, Floral: Flower2, Woody: Leaf, Amber: Sun, Aquatic: Droplets, Green: Leaf }

function ScentProfileDropdown({ selected, onToggle, onClear }: {
  selected: string[]
  onToggle: (profile: string) => void
  onClear: () => void
}) {
  const [isOpen, setIsOpen] = useState(false)
  const dropdown = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  function closeDropdown() {
    setIsOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    if (!isOpen) return
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !dropdown.current?.contains(event.target)) setIsOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDropdown()
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === 'Tab' && !dropdown.current?.contains(document.activeElement)) setIsOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('keyup', onKeyUp)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('keyup', onKeyUp)
    }
  }, [isOpen])

  return (
    <div ref={dropdown} className="profile-dropdown" data-open={isOpen}>
      <button ref={trigger} type="button" className="profile-select" aria-expanded={isOpen} aria-controls={menuId} onClick={() => setIsOpen((open) => !open)}>
        <span>Scent profiles</span>
        <span className="profile-selection">{selected.length === 0 ? 'All scents' : selected.length === 1 ? selected[0] : `${selected.length} selected`}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {isOpen && <div className="profile-menu" id={menuId}>
        <fieldset className="profile-options">
          <legend className="sr-only">Choose one or more scent profiles</legend>
          {profiles.map((profile) => {
            const Icon = profileIcons[profile] ?? Leaf
            return (
              <label className="profile-option" key={profile}>
                <input type="checkbox" checked={selected.includes(profile)} onChange={() => onToggle(profile)} />
                <Icon size={16} aria-hidden="true" />
                <span>{profile}</span>
              </label>
            )
          })}
        </fieldset>
        <div className="profile-menu-actions">
          <button type="button" className="text-button" disabled={selected.length === 0} onClick={onClear}>Clear selection</button>
          <button type="button" className="secondary-button" onClick={closeDropdown}>Done</button>
        </div>
      </div>}
    </div>
  )
}

function matchesChoice(params: URLSearchParams, key: string, candidates: string[]) {
  const choices = params.getAll(key)
  return choices.length === 0 || choices.some((choice) => candidates.includes(choice))
}

function matchingVariants(perfume: StorefrontPerfume, params: URLSearchParams) {
  const maxPrice = Number(params.get('maxPrice'))
  const hasPriceLimit = Number.isFinite(maxPrice) && maxPrice > 0
  return perfume.variants.filter((variant) => (
    (params.getAll('concentration').length === 0 || params.getAll('concentration').some((choice) => concentrationsMatch(choice, variant.concentration)))
    && matchesChoice(params, 'note', effectiveNotes(perfume, variant).flat())
    && (!hasPriceLimit || variant.sizes.some(({ centavos }) => centavos <= Math.round(maxPrice * 100)))
  ))
}

function PerfumeCard({ perfume, variants, orderable, price }: {
  perfume: StorefrontPerfume
  variants: StorefrontPerfume['variants']
  orderable: StorefrontPerfume['variants']
  price: number
}) {
  return (
    <article className={orderable.length ? 'perfume-card' : 'perfume-card perfume-card-unavailable'}>
      <div className="card-photo">
        <img src={perfume.image} alt={`${perfume.name} bottle`} width="570" height="570" loading="lazy" />
        <span className="profile-label" data-profile={perfume.profile}>{perfume.profile}</span>
      </div>
      <div className="card-copy">
        <p className="eyebrow">{perfume.brand}</p>
        <h2>{perfume.name}</h2>
        {!!perfume.importSources?.length && <FragranceCredit />}
        <p className="card-concentration">{variants.map(({ concentration }) => concentration).join(' · ')}</p>
        <div className="card-bottom">
          <span>{orderable.length ? <>From <strong>{formatPrice(price)}</strong></> : 'Unavailable'}</span>
          <RouteLink to={`/perfumes/${perfume.id}?concentration=${encodeURIComponent((orderable[0] ?? variants[0]).concentration)}`} className="view-label" aria-label={`View details for ${perfume.name}`}>View details</RouteLink>
        </div>
      </div>
    </article>
  )
}

export function ShopPage({ catalog, status, onRetry }: {
  catalog: StorefrontPerfume[]
  status: 'loading' | 'error' | 'ready'
  onRetry: () => void
}) {
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search))
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filterGroups = [
    { key: 'availability', label: 'Availability', options: ['Available', 'Unavailable'] },
    { key: 'note', label: 'Fragrance notes', options: [...new Set(catalog.flatMap((perfume) => perfume.variants.flatMap((variant) => effectiveNotes(perfume, variant).flat())))].sort() },
    { key: 'concentration', label: 'Concentration', options: concentrationOptions(catalog.flatMap((perfume) => perfume.variants.map((variant) => variant.concentration))) },
    { key: 'gender', label: 'Gender', options: genders },
    { key: 'occasion', label: 'Occasion', options: [...new Set(catalog.flatMap(({ occasions }) => occasions))].sort() },
  ]
  const query = params.get('q') ?? ''
  const sort = params.get('sort') ?? ''
  const filterCount = filterGroups.reduce((count, { key }) => count + params.getAll(key).length, 0) + Number(params.has('maxPrice'))
  const hasFilters = !!query || params.has('profile') || filterCount > 0

  useEffect(() => {
    const syncParams = () => setParams(new URLSearchParams(window.location.search))
    window.addEventListener('popstate', syncParams)
    return () => window.removeEventListener('popstate', syncParams)
  }, [])

  function updateParams(change: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params)
    change(next)
    const url = new URL(window.location.href)
    url.search = next.toString()
    window.history.replaceState(window.history.state, '', url)
    setParams(next)
  }

  function setParam(key: string, value: string) {
    updateParams((next) => {
      if (value) next.set(key, value)
      else next.delete(key)
    })
  }

  function toggleParam(key: string, value: string) {
    updateParams((next) => {
      if (next.getAll(key).includes(value)) next.delete(key, value)
      else next.append(key, value)
    })
  }

  function clearFilters() {
    updateParams((next) => {
      for (const key of ['q', 'profile', 'maxPrice', ...filterGroups.map(({ key }) => key)]) next.delete(key)
    })
  }

  const search = query.trim().toLocaleLowerCase()
  const results = catalog
    .filter((perfume) => (
      `${perfume.name} ${perfume.brand}`.toLocaleLowerCase().includes(search)
      && matchesChoice(params, 'profile', [perfume.profile])
      && matchesChoice(params, 'gender', [perfume.gender])
      && matchesChoice(params, 'occasion', perfume.occasions)
    ))
    .map((perfume) => {
      const variants = matchingVariants(perfume, params)
      const orderable = variants.filter((variant) => isOrderable(perfume, variant))
      return { perfume, variants, orderable, price: startingPrice(orderable) }
    })
    .filter(({ variants, orderable }) => (
      variants.length > 0 && matchesChoice(params, 'availability', [orderable.length ? 'Available' : 'Unavailable'])
    ))

  if (sort === 'price-asc') results.sort((a, b) => a.price - b.price)
  else if (sort === 'price-desc') results.sort((a, b) => (b.price === Infinity ? -1 : b.price) - (a.price === Infinity ? -1 : a.price))
  else if (sort === 'name') results.sort((a, b) => a.perfume.name.localeCompare(b.perfume.name))
  else results.sort((a, b) => Number(!a.orderable.length) - Number(!b.orderable.length))

  return (
    <>
      <main id="main-content" aria-labelledby="catalog-title">
        <div className="site-container catalog-tools">
          <div className="catalog-heading">
            <h1 id="catalog-title">Shop fragrances</h1>
            <div className="catalog-controls">
              <label className="search-box">
                <Search size={19} aria-hidden="true" />
                <span className="sr-only">Search by perfume or brand</span>
                <input type="search" value={query} placeholder="Perfume or brand" onChange={(event) => setParam('q', event.target.value)} />
              </label>
              <button type="button" className="filter-button" onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
                <SlidersHorizontal size={18} /> Filters{filterCount > 0 && <span className="filter-count">{filterCount}</span>}
              </button>
            </div>
          </div>

          <div id="scent-profiles" className="profile-list" tabIndex={-1}>
            <ScentProfileDropdown selected={params.getAll('profile')} onToggle={(profile) => toggleParam('profile', profile)} onClear={() => setParam('profile', '')} />
          </div>

          <div className="catalog-toolbar">
            <div className="result-info flex flex-wrap items-center gap-x-4 gap-y-1">
              {status === 'ready' && <p role="status">{results.length} {results.length === 1 ? 'fragrance' : 'fragrances'}</p>}
              {hasFilters && <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>}
            </div>
            <label className="sort-control">
              <span className="sr-only">Sort fragrances</span>
              <select value={sort} onChange={(event) => setParam('sort', event.target.value)}>
                <option value="">Available first</option>
                <option value="price-asc">Price · Low to high</option>
                <option value="price-desc">Price · High to low</option>
                <option value="name">Name · A to Z</option>
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </label>
          </div>
        </div>

        <div className="site-container catalog-results">
          {status === 'loading' ? (
            <div className="empty-state" role="status"><p>Loading fragrances…</p></div>
          ) : status === 'error' ? (
            <div className="empty-state">
              <p role="alert">The fragrance catalog couldn't load.</p>
              <button type="button" className="secondary-button" onClick={onRetry}>Try again</button>
            </div>
          ) : results.length > 0 ? (
            <div className="product-grid grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
              {results.map(({ perfume, variants, orderable, price }) => (
                <PerfumeCard key={perfume.id} perfume={perfume} variants={variants} orderable={orderable} price={price} />
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <h2>{catalog.length ? 'No fragrances found' : 'The catalog is empty'}</h2>
              <p>{catalog.length ? 'Try a different search or adjust your filters.' : 'Check back for new fragrances.'}</p>
              {hasFilters && <button type="button" className="primary-button" onClick={clearFilters}>Clear filters</button>}
            </div>
          )}
        </div>
      </main>
      {filtersOpen && (
        <Modal labelId="filter-title" onClose={() => setFiltersOpen(false)} className="filter-modal">
          <div className="filter-content">
            <h2 id="filter-title">Filters</h2>
            {filterGroups.map(({ key, label, options }) => (
              <fieldset className="filter-group" key={key}>
                <legend>{label}</legend>
                <div className="filter-options">
                  {options.map((option) => (
                    <label key={option}>
                      <input type="checkbox" checked={params.getAll(key).includes(option)} onChange={() => toggleParam(key, option)} />
                      {option}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <label className="price-filter">
              Maximum decant price (₱)
              <input type="number" inputMode="decimal" min="1" step="0.01" placeholder="Any price" value={params.get('maxPrice') ?? ''} onChange={(event) => setParam('maxPrice', event.target.value)} />
            </label>
            <div className="filter-actions flex flex-wrap items-center justify-between gap-4">
              <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>
              <button type="button" className="primary-button" onClick={() => setFiltersOpen(false)}>Show {results.length} {results.length === 1 ? 'fragrance' : 'fragrances'}</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
