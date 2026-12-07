// The sandbox behind an interface. The session function talks to this
// interface only, so the limits, the origin check and the headers run in
// tests and on a laptop without Vercel.

export interface SandboxSpec {
  // SHA-256 (hex) of the session credential. The sandbox gets the hash, not
  // the credential: nothing in the sandbox can be used to attach.
  readonly tokenSha256: string;
  // The base URL of the Bible API proxy for this session (our own domain).
  readonly apiBaseUrl: string;
  // The only origin whose pages may open the terminal WebSocket.
  readonly allowedOrigin: string;
  // The only host the sandbox may reach (our own domain).
  readonly egressHost: string;
  // The visitor asked their system for less motion: verbum runs without its
  // animations (VERBUM_NO_MOTION).
  readonly reducedMotion: boolean;
}

export interface StartedSandbox {
  readonly id: string;
  // The WebSocket address of the terminal bridge.
  readonly url: string;
}

export interface SandboxProvider {
  // Starts one sandbox that runs the bridge and verbum. Everything that is
  // not in `spec` (image, command, time limit, size) is fixed in the provider.
  start(spec: SandboxSpec): Promise<StartedSandbox>;
  // Stops the sandbox `id`. Stopping a sandbox that is gone is not an error.
  stop(id: string): Promise<void>;
}
