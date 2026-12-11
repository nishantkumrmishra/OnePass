import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "./WinIcons";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

interface CustomSelectProps<T extends string = string> {
  id?: string;
  ariaLabel?: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  menuAlign?: "left" | "right";
  menuPlacement?: "down" | "up";
  disabled?: boolean;
}

export default function CustomSelect<T extends string = string>({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  className = "",
  menuAlign = "left",
  menuPlacement = "down",
  disabled = false,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(() =>
    Math.max(0, options.findIndex((o) => o.value === value)),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const listId = useId();

  const selectedOption =
    options.find((o) => o.value === value) ?? options[0] ?? null;

  const setOpenState = useCallback(
    (next: boolean) => {
      if (disabled && next) return;
      if (openRef.current === next) return;
      openRef.current = next;
      setOpen(next);
    },
    [disabled],
  );

  useEffect(() => {
    if (!open) return;
    const idx = options.findIndex((o) => o.value === value);
    setHighlightedIdx(idx >= 0 ? idx : 0);

    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenState(false);
      }
    };
    const handleBlur = () => setOpenState(false);
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("blur", handleBlur);
    };
  }, [open, options, value, setOpenState]);

  const handleSelect = (optValue: T) => {
    onChange(optValue);
    setOpenState(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        e.preventDefault();
        setOpenState(true);
      }
      return;
    }

    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      setOpenState(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % Math.max(1, options.length));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIdx(
        (prev) =>
          (prev - 1 + Math.max(1, options.length)) %
          Math.max(1, options.length),
      );
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const target = options[highlightedIdx];
      if (target) handleSelect(target.value);
    }
  };

  return (
    <div
      ref={rootRef}
      className={`custom-select ${open ? "is-open" : ""} ${disabled ? "is-disabled" : ""} ${className}`.trim()}
    >
      <button
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        className="custom-select-trigger"
        onClick={() => setOpenState(!open)}
        onKeyDown={handleKeyDown}
      >
        <span className="custom-select-value">
          {selectedOption?.label ?? ""}
        </span>
        <ChevronDownIcon className="win-icon-sm custom-select-chevron" />
      </button>

      {open && (
        <div
          id={listId}
          role="listbox"
          className={`custom-select-menu ${menuAlign === "right" ? "is-align-right" : ""} ${menuPlacement === "up" ? "is-place-up" : ""}`}
        >
          {options.map((opt, idx) => {
            const selected = opt.value === value;
            const highlighted = idx === highlightedIdx;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`custom-select-option ${selected ? "is-selected" : ""} ${highlighted ? "is-highlighted" : ""}`}
                onMouseEnter={() => setHighlightedIdx(idx)}
                onClick={() => handleSelect(opt.value)}
              >
                <span className="custom-select-option-label">{opt.label}</span>
                <span className="custom-select-option-right">
                  {opt.hint && (
                    <span className="custom-select-option-hint">
                      {opt.hint}
                    </span>
                  )}
                  {selected && (
                    <CheckIcon className="win-icon-sm custom-select-check" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
