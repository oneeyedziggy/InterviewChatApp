type SortOption<T extends string> = {
  value: T;
  label: string;
  shortLabel: string;
};

export function SortPill<T extends string>({
  label,
  name,
  options,
  value,
  onChange,
  disabled,
  hideLegend = false,
}: {
  label: string;
  name: string;
  options: readonly SortOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  hideLegend?: boolean;
}) {
  return (
    <fieldset className="app-category-sort" aria-label={label} disabled={disabled}>
      <legend hidden={hideLegend}>{label}</legend>
      <div className="app-sort-pill">
        <span
          className="app-sort-pill-indicator"
          aria-hidden="true"
          style={{ transform: `translateX(${options.findIndex((option) => option.value === value) * 100}%)` }}
        />
        {options.map((option) => (
          <label key={option.value} title={option.label}>
            <input
              type="radio"
              name={name}
              value={option.value}
              aria-label={option.label}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.shortLabel}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
