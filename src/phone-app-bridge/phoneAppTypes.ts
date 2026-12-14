// Shapes shared with electron/phoneAppServer.cjs (our own Android app over the home network).

export interface PhoneAppDevice {
  connected: boolean;
  id: string;
  keyLevel: 'strongbox' | 'tee' | 'software' | 'unknown' | string;
  lastSeenAt: number;
  name: string;
  pairedAt: number;
  revoked: boolean;
}

export interface PhoneAppStatus {
  devices: PhoneAppDevice[];
  enabled: boolean;
  hosts: string[];
  lastError: string;
  pairingExpiresAt: number;
  pcId: string;
  port: number;
  running: boolean;
}

export interface PhoneAppPairing {
  expiresAt: number;
  hosts: string[];
  ok: true;
  payload: string;
  port: number;
  qrDataUrl: string;
}

/** A message from a paired phone. It passed the phone-key signature check. */
export interface PhoneAppInboundMessage {
  at: number;
  clientId: string;
  deviceId: string;
  deviceName: string;
  /** Sent with the owner's own key (the paired phone), not guessed from the channel. */
  fromOwnerKey: true;
  mode: 'single' | 'group';
  targetPetId: string;
  text: string;
  /** The phone's 她的声音 switch: answer this message in her voice too. */
  wantsVoice: boolean;
}

export type PhoneAppResult = { ok: true } | { error?: string; ok: false };
