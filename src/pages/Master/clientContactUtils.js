// Blank person row for the Client Master form. `key` is a local React key
// only; `id` is the lto_client_contacts.id once the person has been saved.
let localKeySeq = 0;
export const emptyContact = (isPrimary = false) => ({
  key: `new-${++localKeySeq}`,
  id: null,
  person_name: "",
  mobile: "",
  email: "",
  designation: "",
  is_primary: isPrimary,
  birthday: "",
  marriage_anniversary: "",
});
