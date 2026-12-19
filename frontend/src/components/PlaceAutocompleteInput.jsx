import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { api } from '../services/api';

/**
 * Live type-ahead place autocomplete powered by OpenStreetMap Nominatim (via backend).
 * - Automatically suggests places as the user types (300ms debounce, min 3 chars)
 * - Cancels stale in-flight requests via AbortController
 * - Full keyboard navigation (ArrowDown / ArrowUp / Enter / Escape)
 */
export function PlaceAutocompleteInput({
  id,
  value,
  onChange,
  onSelect,
  onError,
  placeholder = 'Start typing a place or landmark...',
  inputClassName = 'cw-input pr-16',
  pill = false,
  limit = 5,
}) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [justSelected, setJustSelected] = useState(false);

  const wrapperRef = useRef(null);
  const abortRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Debounced live autocomplete fetch
  useEffect(() => {
    if (justSelected) {
      setJustSelected(false);
      return undefined;
    }

    const trimmed = (value || '').trim();
    if (trimmed.length < 3) {
      if (abortRef.current) abortRef.current.abort();
      setSuggestions([]);
      setLoading(false);
      setOpen(false);
      return undefined;
    }

    const timer = setTimeout(async () => {
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      try {
        const res = await api.geocode(trimmed, limit, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const list = res?.results || [];
        setSuggestions(list);
        setActiveIndex(-1);
        setOpen(true);
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        if (onError) onError(err.message || 'Unable to fetch location suggestions.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [value, limit, onError, justSelected]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const chooseSuggestion = (item) => {
    setJustSelected(true);
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    onChange(item.display_name);
    onSelect({ lat: item.lat, lng: item.lng, label: item.display_name });
  };

  const handleClear = () => {
    if (abortRef.current) abortRef.current.abort();
    setJustSelected(false);
    setSuggestions([]);
    setOpen(false);
    setLoading(false);
    onChange('');
    onSelect(null);
  };

  const handleKeyDown = (e) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (idx <= 0 ? suggestions.length - 1 : idx - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      chooseSuggestion(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapperRef} className="relative flex-1 min-w-0">
      <div className="relative">
        <Search className="w-4 h-4 text-greige-dark absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            onSelect(null);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          className={`${inputClassName} ${pill ? 'pl-10' : 'pl-10'}`}
        />

        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {loading && (
            <Loader2 className="w-4 h-4 text-teal animate-spin" aria-label="Searching suggestions" />
          )}
          {value && (
            <button
              type="button"
              onClick={handleClear}
              className="w-5 h-5 rounded-full bg-oat hover:bg-gold text-bordeaux flex items-center justify-center transition-colors"
              aria-label="Clear location"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {open && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 rounded-2xl bg-vanilla-light border-[1.5px] border-bordeaux shadow-nb-md divide-y divide-oat overflow-hidden max-h-64 overflow-y-auto"
        >
          {suggestions.length === 0 ? (
            <li className="px-4 py-3 text-xs font-semibold text-greige-dark">
              No matching locations found. Try adding a city or landmark name.
            </li>
          ) : (
            suggestions.map((item, idx) => {
              const parts = item.display_name.split(',');
              const primary = parts[0]?.trim() || item.display_name;
              const secondary = parts.slice(1).join(',').trim();
              const isActive = idx === activeIndex;
              return (
                <li key={`${item.lat}-${item.lng}-${idx}`} role="option" aria-selected={isActive}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      chooseSuggestion(item);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors ${
                      isActive ? 'bg-gold-soft' : 'hover:bg-gold-soft/70'
                    }`}
                  >
                    <MapPin className="w-4 h-4 text-cherry shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-bordeaux truncate">{primary}</p>
                      {secondary && (
                        <p className="text-[11px] font-medium text-charcoal-light truncate mt-0.5">
                          {secondary}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
