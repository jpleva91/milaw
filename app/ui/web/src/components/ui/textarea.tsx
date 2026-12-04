import * as React from "react"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Textarea as SdkTextarea } from "@ui-sdk/react/textarea"

// Spec-01's textarea, with the input's own props passed through so it can be
// controlled and can send on Enter.
function Textarea({ label, ...props }: { label: string } & React.ComponentProps<typeof SdkTextarea>) {
  return (
    <Field data-kit="field">
      <FieldLabel data-kit="label">{label}</FieldLabel>
      <SdkTextarea data-kit="input" data-multiline="" {...props} />
    </Field>
  )
}

export { Textarea }
