import type { InputHTMLAttributes } from "react";

interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
}

export default function FormField({ label, error, id, ...inputProps }: FormFieldProps) {
  const fieldId = id ?? inputProps.name;
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <input
        id={fieldId}
        className={error ? "has-error" : undefined}
        aria-invalid={Boolean(error)}
        {...inputProps}
      />
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}
