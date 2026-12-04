import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup as SdkRadioGroup, RadioIndicator } from "@ui-sdk/react/radio"

// Spec-01's radio keys, controlled, with a value separate from the printed label.
function RadioGroup({
  label,
  options,
  value,
  onValueChange,
}: {
  label: string
  options: { value: string; label: string }[]
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <Field data-kit="field">
      <FieldLabel data-kit="label">{label}</FieldLabel>
      <SdkRadioGroup data-kit="radio-group" value={value} onValueChange={(next) => next && onValueChange(String(next))}>
        {options.map((option) => (
          <label key={option.value} data-kit="check" data-value={option.value}>
            <Radio value={option.value} data-kit="radio">
              <RadioIndicator data-kit="radio-indicator" keepMounted />
            </Radio>
            <span data-kit="label">{option.label}</span>
          </label>
        ))}
      </SdkRadioGroup>
    </Field>
  )
}

export { RadioGroup }
