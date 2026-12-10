export function hasSubstantiveText(text: string): boolean {
  return /[\p{L}\p{N}][\s\S]*[\p{L}\p{N}]/u.test(text);
}

export function retellingError(text: unknown, received: { text: string }[]): string | undefined {
  if (typeof text !== "string" || !text.trim()) return "The model returned an empty retelling.";
  // Keep already-short messages usable, but reject isolated output from a substantive input.
  if (!/[\p{L}\p{N}]/u.test(text) || (!hasSubstantiveText(text) && received.some(({ text }) => hasSubstantiveText(text)))) {
    return "The model returned an incomplete retelling fragment.";
  }
}
