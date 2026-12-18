import type { PasskeyAuthError } from "@evolu/web";

export type PasskeyErrorKey = "refused" | "unavailable" | "wrongKey" | "unknown";

/**
 * Ошибка passkey → ключ текста. Отказ (`Refused`) WebAuthn не уточняет: это и
 * закрытое окно, и удалённый passkey, и менеджер паролей, который не отдаёт
 * PRF. `Unavailable` — менеджер точно без PRF.
 */
export function passkeyErrorKey(error: PasskeyAuthError): PasskeyErrorKey {
  switch (error.type) {
    case "DeviceSecretKeyRefused":
      return "refused";
    case "DeviceSecretKeyUnavailable":
      return "unavailable";
    case "DeviceSecretUnwrapError":
      return "wrongKey";
    default:
      return "unknown";
  }
}
