import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDownIcon } from '../icons.tsx';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  label: string;
  value: string;
  options: readonly FilterOption[];
  onChange: (value: string) => void;
  onOpen?: () => void;
}

export function FilterSelect({ label, value, options, onChange, onOpen }: FilterSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const current = options.find((option) => option.value === value);
  const display = current && value !== '' ? current.label : label;
  const isActive = open || value !== '';

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const toggle = () => {
    setOpen((previous) => {
      const next = !previous;
      if (next) onOpen?.();
      return next;
    });
  };

  return (
    <div className={`filter-select${isActive ? ' is-active' : ''}${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        className="filter-select-trigger"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={toggle}
      >
        <span className="filter-select-label">{display}</span>
        <ChevronDownIcon className="filter-select-chevron" />
      </button>
      {open && (
        <div className="filter-select-menu" id={menuId} role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              key={option.value === '' ? '__all__' : option.value}
              className={`filter-select-option${option.value === value ? ' is-selected' : ''}`}
              type="button"
              role="option"
              aria-selected={option.value === value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
