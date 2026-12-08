export {};

declare global {
  interface Window {
    __DISABLE_SW__?: boolean;
  }
}
