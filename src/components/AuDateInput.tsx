import React, { useEffect, useRef, useState } from 'react';
import {
  auDateInputToIso,
  auDateTimeInputToIso,
  isoToAuDateInput,
  isoToAuDateTimeInput,
  maskAuDateInput,
  maskAuDateTimeInput,
} from '../lib/formatDate.ts';

/**
 * Australian dd/mm/yyyy text date input. Native type="date" renders
 * MM/DD/YYYY in US-locale browsers regardless of page lang, so dates are
 * typed as text here and stored/emitted as ISO yyyy-mm-dd internally.
 */
export const AuDateInput: React.FC<{
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}> = ({ value, onChange, required, className, id, 'aria-label': ariaLabel, 'aria-describedby': ariaDescribedBy }) => {
  const [text, setText] = useState(() => isoToAuDateInput(value));
  const emitted = useRef(value);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(isoToAuDateInput(value));
    }
  }, [value]);

  const invalid = text.trim() !== '' && !auDateInputToIso(text);
  useEffect(() => {
    ref.current?.setCustomValidity(invalid ? 'Enter the date as dd/mm/yyyy.' : '');
  }, [invalid, text]);

  return (
    <input
      ref={ref}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="dd/mm/yyyy"
      title="Date format: dd/mm/yyyy"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      required={required}
      value={text}
      onChange={(e) => {
        const masked = maskAuDateInput(e.target.value);
        setText(masked);
        const iso = auDateInputToIso(masked) ?? '';
        emitted.current = iso;
        onChange(iso);
      }}
      onBlur={() => {
        const iso = auDateInputToIso(text);
        if (iso) setText(isoToAuDateInput(iso));
      }}
      className={className}
    />
  );
};

/** dd/mm/yyyy hh:mm (24-hour) text input; emits local yyyy-mm-ddThh:mm. */
export const AuDateTimeInput: React.FC<{
  value: string;
  onChange: (localIso: string) => void;
  required?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}> = ({ value, onChange, required, className, id, 'aria-label': ariaLabel, 'aria-describedby': ariaDescribedBy }) => {
  const [text, setText] = useState(() => isoToAuDateTimeInput(value));
  const emitted = useRef(value);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(isoToAuDateTimeInput(value));
    }
  }, [value]);

  const invalid = text.trim() !== '' && !auDateTimeInputToIso(text);
  useEffect(() => {
    ref.current?.setCustomValidity(invalid ? 'Enter date and time as dd/mm/yyyy hh:mm (24-hour).' : '');
  }, [invalid, text]);

  return (
    <input
      ref={ref}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="dd/mm/yyyy hh:mm"
      title="Date and time format: dd/mm/yyyy hh:mm (24-hour)"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      required={required}
      value={text}
      onChange={(e) => {
        const masked = maskAuDateTimeInput(e.target.value);
        setText(masked);
        const iso = auDateTimeInputToIso(masked) ?? '';
        emitted.current = iso;
        onChange(iso);
      }}
      onBlur={() => {
        const iso = auDateTimeInputToIso(text);
        if (iso) setText(isoToAuDateTimeInput(iso));
      }}
      className={className}
    />
  );
};
