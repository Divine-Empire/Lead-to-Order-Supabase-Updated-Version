// Fields a form filled in from the picked company, so they can be taken back
// when another company is chosen, without touching what the user typed.

// The values that would really change the form: non-empty and different.
export const changedValues = (values, form) =>
  Object.fromEntries(Object.entries(values).filter(([key, value]) => value && value !== form[key]));

// Blanks every auto-filled field that still holds its auto-filled value.
export const clearAutoFilled = (form, autoFilled) => ({
  ...form,
  ...Object.fromEntries(Object.entries(autoFilled).filter(([key, value]) => value && form[key] === value).map(([key]) => [key, ""])),
});
