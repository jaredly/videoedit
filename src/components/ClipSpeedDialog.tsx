import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  canonicalizeSpeed,
  formatSpeed,
  MAX_AUDIO_SPEED,
  MAX_SPEED,
  MIN_SPEED,
  SPEED_STEP,
} from "../domain/speed";
import type { Clip, Speed } from "../domain/types";

type Props = {
  clip: Clip;
  onApply: (speed: Speed) => void;
  onDismiss: () => void;
};

const validationMessage = `Enter a multiplier from ${MIN_SPEED} to ${MAX_SPEED} in increments of ${SPEED_STEP.toFixed(2)}.`;

export function ClipSpeedDialog({ clip, onApply, onDismiss }: Props) {
  const [draft, setDraft] = useState(formatSpeed(clip.speed));
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const speed = draft.trim() ? canonicalizeSpeed(Number(draft)) : null;
    if (speed === null) {
      setError(validationMessage);
      inputRef.current?.focus();
      return;
    }
    onApply(speed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      "input:not(:disabled), button:not(:disabled)",
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <section
        ref={dialogRef}
        className="clip-speed-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="clip-speed-title"
        onKeyDown={handleKeyDown}
      >
        <h2 id="clip-speed-title">Clip speed</h2>
        <form onSubmit={submit} noValidate>
          <label htmlFor="clip-speed-input">Speed multiplier</label>
          <div className="speed-input-wrap">
            <input
              ref={inputRef}
              id="clip-speed-input"
              className="speed-input"
              type="number"
              inputMode="decimal"
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={SPEED_STEP}
              value={draft}
              aria-invalid={Boolean(error)}
              aria-describedby={`clip-speed-audio-note${error ? " clip-speed-error" : ""}`}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
              }}
            />
            <span aria-hidden="true">x</span>
          </div>
          <p id="clip-speed-audio-note" className="dialog-note">
            Audio is dropped above {MAX_AUDIO_SPEED}x.
          </p>
          {error && <p id="clip-speed-error" className="dialog-error">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary-button" onClick={onDismiss}>Cancel</button>
            <button type="submit" className="primary-button">Apply</button>
          </div>
        </form>
      </section>
    </div>
  );
}
