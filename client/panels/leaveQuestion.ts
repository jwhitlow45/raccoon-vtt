/** What Leave room asks first, for what leaving would cut short or lose, or null to leave at once. */
export function leaveQuestion(on: { uploading: boolean; unsavedEncounter: boolean }): string | null {
  if (on.uploading && on.unsavedEncounter) {
    return "A PDF is still uploading, and your encounter has changes you haven't saved. Leave anyway? You lose the changes, and this device offers to remove the PDF's pages next time.";
  }
  // The PDF's own words (docs/design/design-v1-pdf-handouts.md 4.1.6).
  if (on.uploading) return "A PDF is still uploading. Leave anyway? This device offers to remove its pages next time.";
  if (on.unsavedEncounter) return "Your encounter has changes you haven't saved. Leave anyway? You lose the changes.";
  return null;
}
