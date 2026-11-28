/**
 * Passkey managers and security keys we recommend when a device can't use the WebAuthn PRF
 * extension (required to unlock family data). Support changes quickly: re-check vendors'
 * release notes and update this list. Last reviewed: 2026-11-28.
 *
 * Labels and notes are translated via messages/en.json (`passkeys.providers.<id>`).
 */
export type PasskeyProviderKind = "built-in" | "paid" | "open-source" | "hardware";

export interface PasskeyProvider {
  id: string;
  kind: PasskeyProviderKind;
  url: string;
  /** Works with PRF today, per the last review. */
  prf: "yes" | "partial" | "not-yet";
}

/** When the list below was last checked against vendors' release notes (YYYY-MM-DD). */
export const PASSKEY_PROVIDERS_REVIEWED = "2026-11-28";

/** Display order of the groups on /passkeys/unsupported. */
export const PASSKEY_PROVIDER_KINDS: PasskeyProviderKind[] = [
  "built-in",
  "paid",
  "open-source",
  "hardware",
];

export const PASSKEY_PROVIDERS: PasskeyProvider[] = [
  { id: "apple", kind: "built-in", url: "https://support.apple.com/en-us/102195", prf: "yes" },
  { id: "google", kind: "built-in", url: "https://passwords.google/", prf: "yes" },
  {
    id: "windows-hello",
    kind: "built-in",
    url: "https://support.microsoft.com/windows/passkeys",
    prf: "partial",
  },
  { id: "1password", kind: "paid", url: "https://1password.com/", prf: "yes" },
  { id: "enpass", kind: "paid", url: "https://www.enpass.io/", prf: "partial" },
  { id: "yubikey", kind: "hardware", url: "https://www.yubico.com/", prf: "partial" },
  { id: "nitrokey", kind: "open-source", url: "https://www.nitrokey.com/", prf: "partial" },
  { id: "solokeys", kind: "open-source", url: "https://solokeys.com/", prf: "partial" },
  { id: "bitwarden", kind: "open-source", url: "https://bitwarden.com/", prf: "not-yet" },
  { id: "proton-pass", kind: "open-source", url: "https://proton.me/pass", prf: "not-yet" },
  { id: "keepassxc", kind: "open-source", url: "https://keepassxc.org/", prf: "not-yet" },
];
