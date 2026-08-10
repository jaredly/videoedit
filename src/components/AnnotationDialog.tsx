import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ANNOTATION_POSITIONS,
  MAX_ANNOTATION_FONT_SIZE_PX,
  MIN_ANNOTATION_FONT_SIZE_PX,
  canonicalizeAnnotationSettings,
  defaultAnnotationSettings,
} from "../domain/annotation";
import type {
  AnnotationFontOption,
  AnnotationPosition,
  AnnotationSettings,
} from "../domain/types";

type Props = {
  settings: AnnotationSettings | null;
  fonts: readonly AnnotationFontOption[] | null;
  fontError: string | null;
  mediaWidth: number;
  mediaHeight: number;
  onApply: (settings: AnnotationSettings) => void;
  onRemove: () => void;
  onDismiss: () => void;
};

const POSITION_LABELS: Record<AnnotationPosition, string> = {
  "top-left": "Top left",
  "top-center": "Top center",
  "top-right": "Top right",
  "left-center": "Left center",
  center: "Center",
  "right-center": "Right center",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom center",
  "bottom-right": "Bottom right",
};

export function AnnotationDialog(props: Props) {
  const initial = props.settings ?? defaultAnnotationSettings(
    props.mediaWidth,
    props.mediaHeight,
    props.fonts?.[0]?.family,
  );
  const [family, setFamily] = useState(initial.fontFamily);
  const [size, setSize] = useState(String(initial.fontSizePx));
  const [color, setColor] = useState(initial.color);
  const [bold, setBold] = useState(initial.bold);
  const [position, setPosition] = useState(initial.position);
  const [margin, setMargin] = useState(String(initial.marginPx));
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const familyRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (props.fonts) familyRef.current?.focus();
  }, [props.fonts]);

  useEffect(() => {
    if (props.settings || !props.fonts?.length) return;
    if (!props.fonts.some((font) => font.family === family)) {
      setFamily(props.fonts[0].family);
      setBold(props.fonts[0].supportsBold);
    }
  }, [family, props.fonts, props.settings]);

  const selectedFont = props.fonts?.find((font) => font.family === family);
  const missingFamily = Boolean(props.settings && props.fonts && !selectedFont);
  const clearError = () => setError(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!props.fonts) return;
    const candidate: AnnotationSettings = {
      fontFamily: family,
      fontSizePx: Number(size),
      color,
      bold,
      position,
      marginPx: Number(margin),
    };
    const result = canonicalizeAnnotationSettings(
      candidate,
      props.mediaWidth,
      props.mediaHeight,
      props.fonts,
    );
    if (!result.settings) {
      setError(result.error);
      return;
    }
    props.onApply(result.settings);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      props.onDismiss();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      "input:not(:disabled), select:not(:disabled), button:not(:disabled)",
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
    <div className="dialog-backdrop" role="presentation">
      <section
        ref={dialogRef}
        className="annotation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="annotation-title"
        onKeyDown={handleKeyDown}
      >
        <h2 id="annotation-title">{props.settings ? "Edit annotation" : "Add annotation"}</h2>
        <form onSubmit={submit} noValidate>
          <label htmlFor="annotation-font">Font</label>
          <select
            ref={familyRef}
            id="annotation-font"
            value={family}
            disabled={!props.fonts}
            onChange={(event) => {
              const nextFamily = event.target.value;
              setFamily(nextFamily);
              const nextFont = props.fonts?.find((font) => font.family === nextFamily);
              if (nextFont && !nextFont.supportsBold) setBold(false);
              clearError();
            }}
          >
            {!props.fonts && <option>Loading fonts</option>}
            {missingFamily && <option value={family}>{family} (missing)</option>}
            {props.fonts?.map((font) => <option key={font.family}>{font.family}</option>)}
          </select>

          <label htmlFor="annotation-size">Font size</label>
          <div className="unit-input">
            <input
              id="annotation-size"
              type="number"
              inputMode="numeric"
              min={MIN_ANNOTATION_FONT_SIZE_PX}
              max={MAX_ANNOTATION_FONT_SIZE_PX}
              step={1}
              value={size}
              onChange={(event) => { setSize(event.target.value); clearError(); }}
            />
            <span aria-hidden="true">px</span>
          </div>

          <label htmlFor="annotation-color-value">Color</label>
          <div className="annotation-color-control">
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#ffffff"}
              aria-label="Annotation color"
              onChange={(event) => { setColor(event.target.value); clearError(); }}
            />
            <input
              id="annotation-color-value"
              value={color}
              spellCheck={false}
              onChange={(event) => { setColor(event.target.value); clearError(); }}
            />
          </div>

          <span className="annotation-field-label">Weight</span>
          <label className="checkbox-control">
            <input
              type="checkbox"
              checked={bold}
              disabled={!selectedFont?.supportsBold}
              onChange={(event) => { setBold(event.target.checked); clearError(); }}
            />
            <span>Bold</span>
          </label>

          <span className="annotation-field-label">Position</span>
          <div className="position-picker" role="group" aria-label="Annotation position">
            {ANNOTATION_POSITIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={position === value ? "active" : undefined}
                aria-label={POSITION_LABELS[value]}
                aria-pressed={position === value}
                onClick={() => { setPosition(value); clearError(); }}
              >
                <span aria-hidden="true" />
              </button>
            ))}
          </div>

          <label htmlFor="annotation-margin">Edge margin</label>
          <div className="unit-input">
            <input
              id="annotation-margin"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={margin}
              disabled={position === "center"}
              onChange={(event) => { setMargin(event.target.value); clearError(); }}
            />
            <span aria-hidden="true">px</span>
          </div>

          <div className="annotation-message" aria-live="polite">
            {props.fontError && <p>{props.fontError}</p>}
            {error && <p className="dialog-error">{error}</p>}
          </div>
          <div className="annotation-dialog-actions">
            {props.settings && (
              <button type="button" className="danger-button" onClick={props.onRemove}>
                Remove annotation
              </button>
            )}
            <span />
            <button type="button" className="secondary-button" onClick={props.onDismiss}>Cancel</button>
            <button type="submit" className="primary-button" disabled={!props.fonts}>Apply</button>
          </div>
        </form>
      </section>
    </div>
  );
}
